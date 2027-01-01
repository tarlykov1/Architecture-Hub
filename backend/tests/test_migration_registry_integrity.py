"""Negative controls for pre-existing future tables and copy-only preservation."""
import re
import sqlite3

import pytest
from sqlalchemy import create_engine

from test_migration_copy_dry_run import _scenario_database, _runner, _config
from test_schema_readonly_preflight import _checker
from app.main import Base


# Each fixture keeps the real table name and columns. No row violation is
# necessary to demonstrate that a declaration is absent or incompatible.
DEFECTS = [
    ("equipment_locations", r",\s+UNIQUE \(city, site, building, room, rack\)", "",
     "missing_registry_unique_keys"),
    ("equipment_components", r"PRIMARY KEY \(asset_id, component_id\)",
     "PRIMARY KEY (component_id, asset_id)", "incompatible_registry_primary_keys"),
    ("equipment_components", r"(REFERENCES network_assets \(id\)) ON DELETE CASCADE",
     r"\1", "missing_registry_foreign_keys"),
    ("equipment_components", r"(REFERENCES infrastructure_items \(id\)) ON DELETE CASCADE",
     r"\1", "missing_registry_foreign_keys"),
    ("equipment_profiles", r",\s+FOREIGN KEY\(location_id\) REFERENCES equipment_locations \(id\)",
     "", "missing_registry_foreign_keys"),
    ("technical_decision_change_plans", r"(REFERENCES technical_decisions \(id\)) ON DELETE CASCADE",
     r"\1", "missing_registry_foreign_keys"),
    ("technical_decision_change_plans", r"changes JSON NOT NULL", "changes JSON",
     "incompatible_registry_nullability"),
    ("shared_views", r",\s+CONSTRAINT uq_shared_view_layer_name UNIQUE \(layer, name\)",
     "", "missing_registry_unique_keys"),
]


def _bootstrap(path, monkeypatch, head=False):
    url, obj_id = _scenario_database(path, monkeypatch)
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    engine.dispose()
    if head:
        from alembic import command
        command.upgrade(_config(url), "head")
        report, code = _checker().check(path)
        assert code == 0, report
    return obj_id


@pytest.mark.parametrize("table,pattern,replacement,field", DEFECTS)
@pytest.mark.parametrize("head", [True, False], ids=["direct-head", "upgrade-copy"])
def test_same_columns_do_not_hide_missing_declarations(tmp_path, monkeypatch, table, pattern,
                                                       replacement, field, head):
    path = tmp_path / "synthetic-registry.sqlite"
    _bootstrap(path, monkeypatch, head=head)
    with sqlite3.connect(path) as db:
        ddl = db.execute("SELECT sql FROM sqlite_master WHERE name=?", (table,)).fetchone()[0]
        incompatible, changed = re.subn(pattern, replacement, ddl)
        assert changed == 1, ddl
        db.execute(f'DROP TABLE "{table}"')
        db.execute(incompatible)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    source = path.read_bytes()
    if head:
        report, code = _checker().check(path)
        assert report["actual_revision"] == _checker().EXPECTED_REVISION
        assert report["sqlite_integrity"] == "ok"
        assert not report["missing_columns"] and not report["missing_tables"]
        assert report["broken_foreign_key_count"] == 0
        assert report["status"] == "BLOCKED" and code == 2, report
        assert report[field] and report[field][0][0] == table
    else:
        report, code = _runner().dry_run(path)
        assert report["copy_revision"] == _checker().EXPECTED_REVISION
        assert report["foreign_key_issues_after"] == 0
        assert report["status"] == "BLOCKED" and code == 2, report
        assert report["schema_check"] == "BLOCKED"
    assert path.read_bytes() == source


def _seed(path, monkeypatch):
    obj = _bootstrap(path, monkeypatch)
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO infrastructure_items VALUES (?,?,NULL,'vm','synthetic','','{}')",
                   ("component-a", obj))
        db.execute("INSERT INTO infrastructure_items VALUES (?,?,NULL,'vm','synthetic','','{}')",
                   ("component-b", obj))
        db.execute("INSERT INTO network_assets VALUES ('asset-a','synthetic','switch','','','draft')")
        db.execute("INSERT INTO equipment_locations VALUES ('location-a','city','site','building','room','rack')")
        db.execute("INSERT INTO equipment_locations VALUES ('location-b','city','site','building','room','other')")
        db.execute("INSERT INTO equipment_profiles VALUES ('asset-a','location-a','inventory','serial','model')")
        db.execute("INSERT INTO equipment_components VALUES ('asset-a','component-a')")
        db.execute("INSERT INTO technical_decisions VALUES ('decision-a','synthetic','',?,'draft','qa',1,'hash','[]','[]','[]','2027-01-01','2027-01-01',NULL)", (obj,))
        db.execute("INSERT INTO technical_decision_change_plans VALUES ('decision-a','[]')")
        db.execute("INSERT INTO shared_views VALUES ('view-a','systems','synthetic','query','all','all','2027-01-01')")
        assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_populated_copy_preserves_registry_values(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-populated.sqlite"
    _seed(path, monkeypatch)
    source = path.read_bytes()
    report, code = _runner().dry_run(path)
    assert code == 0, report
    assert report["existing_table_row_counts_preserved"] is True
    assert report["protected_registry_records_preserved"] is True
    assert not report["changed_protected_registry_tables"]
    assert path.read_bytes() == source


@pytest.mark.parametrize("table,sql", [
    ("equipment_locations", "UPDATE equipment_locations SET city='changed' WHERE id='location-a'"),
    ("equipment_profiles", "UPDATE equipment_profiles SET location_id='location-b'"),
    ("equipment_components", "UPDATE equipment_components SET component_id='component-b'"),
    ("technical_decision_change_plans", "UPDATE technical_decision_change_plans SET changes='[{}]'"),
    ("shared_views", "UPDATE shared_views SET id='other-view', query='changed'"),
])
def test_equal_counts_and_valid_foreign_keys_do_not_hide_record_changes(tmp_path, monkeypatch, table, sql):
    from alembic import command
    import os
    path = tmp_path / "synthetic-populated.sqlite"
    _seed(path, monkeypatch)
    source = path.read_bytes()
    actual_upgrade = command.upgrade

    def mutate_disposable_copy(config, revision):
        actual_upgrade(config, revision)
        target = os.environ["DATABASE_URL"].removeprefix("sqlite:///")
        assert target != str(path)
        with sqlite3.connect(target) as db:
            db.execute(sql)
            assert not db.execute("PRAGMA foreign_key_check").fetchall()

    monkeypatch.setattr(command, "upgrade", mutate_disposable_copy)
    report, code = _runner().dry_run(path)
    assert report["existing_table_row_counts_preserved"] is True
    assert report["schema_check"] == "PASS"
    assert report["foreign_key_issues_after"] == 0
    assert report["status"] == "BLOCKED" and code == 2, report
    assert report["protected_registry_records_preserved"] is False
    assert report["changed_protected_registry_tables"] == [table]
    assert path.read_bytes() == source
