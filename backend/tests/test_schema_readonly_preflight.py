"""Read-only operations preflight detects out-of-sync Alembic revisions.

This test never reads or mutates the real Architecture Hub VPS database.
"""
from pathlib import Path
import importlib.util
import re
import sqlite3

import pytest

from alembic import command
from alembic.config import Config


def _checker():
    path=Path(__file__).resolve().parents[2]/"scripts"/"check_test_schema.py"
    spec=importlib.util.spec_from_file_location("archhub_test_schema_checker",path)
    assert spec is not None and spec.loader is not None
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_readonly_schema_check_passes_at_head_and_reports_outdated_revision(tmp_path,monkeypatch):
    checker=_checker()
    path=tmp_path/"QA-WORK-schema-preflight.sqlite"
    url="sqlite:///"+str(path)
    monkeypatch.setenv("DATABASE_URL",url)
    root=Path(__file__).resolve().parents[1]
    cfg=Config(str(root/"alembic.ini"))
    cfg.set_main_option("script_location",str(root/"alembic"))
    command.upgrade(cfg,"head")
    passed,code=checker.check(path)
    assert code==0,passed
    assert passed["status"]=="PASS"
    assert passed["actual_revision"]=="0022_equipment_locations"
    assert passed["broken_foreign_key_count"]==0
    assert not passed["missing_indexes"]
    assert not passed["missing_columns"]
    assert not passed["missing_tables"]
    with sqlite3.connect(path) as db:
        db.execute("UPDATE alembic_version SET version_num = ?",("0020_business_process_passports",))
        db.commit()
    report,code=checker.check(path)
    assert code==2
    assert report["status"]=="BLOCKED"
    assert report["actual_revision"]=="0020_business_process_passports"
    assert "test Alembic migration" in report["next_action"]
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone()[0]=="0020_business_process_passports"


def test_readonly_schema_check_never_creates_missing_database(tmp_path):
    checker=_checker()
    nonexistent=tmp_path/"QA-WORK-missing.sqlite"
    report,code=checker.check(nonexistent)
    assert code==3
    assert report["status"]=="BLOCKED"
    assert not nonexistent.exists()



def test_release_preflight_requires_exact_current_alembic_revision():
    """Release readiness cannot silently accept an obsolete known stamp."""
    import subprocess
    root=Path(__file__).resolve().parents[2]
    checker=_checker()
    script=root/"scripts"/"preflight_test_release.sh"
    body=script.read_text(encoding="utf-8")
    assert 'expected = "'+checker.EXPECTED_REVISION+'"' in body
    assert "revisions[0] != expected" in body
    assert "dry_run_test_migrations.py" in body
    assert '"$SCRIPT_DIR/check_test_schema.py" --db "$snapshot/architecture_hub.db" ||' in body
    assert body.index("snapshot schema differs") < body.index("READY_FOR_TEST_RELEASE_PRECHECK=1")
    subprocess.run(["bash","-n",str(script)],check=True,capture_output=True,text=True)

@pytest.mark.parametrize(("defect", "field", "detail"), [
    ("wrong_column", "incompatible_scenario_indexes",
     ("flow_scenarios", "ix_flow_scenarios_process_id")),
    ("partial_index", "incompatible_scenario_indexes",
     ("flow_scenarios", "ix_flow_scenarios_process_id")),
    ("missing_fk", "missing_scenario_foreign_keys",
     ("flow_scenario_steps", "flow_id", "data_flows", "id", "NO ACTION", "NO ACTION")),
    ("missing_cascade", "missing_scenario_foreign_keys",
     ("flow_scenario_steps", "scenario_id", "flow_scenarios", "id", "NO ACTION", "CASCADE")),
    ("missing_position_unique", "missing_scenario_unique_keys",
     ("flow_scenario_steps", ("scenario_id", "position"))),
])
def test_head_revision_does_not_hide_incompatible_scenario_structure(tmp_path, monkeypatch, defect, field, detail):
    checker = _checker()
    path = tmp_path / "QA-WORK-synthetic-scenario-schema.sqlite"
    monkeypatch.setenv("DATABASE_URL", "sqlite:///" + str(path))
    backend = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend / "alembic"))
    command.upgrade(cfg, "head")
    baseline, code = checker.check(path)
    assert code == 0, baseline

    with sqlite3.connect(path) as db:
        if defect in {"wrong_column", "partial_index"}:
            db.execute("DROP INDEX ix_flow_scenarios_process_id")
            definition = (
                "flow_scenarios(revision)" if defect == "wrong_column"
                else "flow_scenarios(process_id) WHERE process_id IS NOT NULL"
            )
            db.execute("CREATE INDEX ix_flow_scenarios_process_id ON " + definition)
        else:
            table = db.execute(
                "SELECT sql FROM sqlite_master WHERE name='flow_scenario_steps'"
            ).fetchone()[0]
            fragment = {
                "missing_fk": r",\s+FOREIGN KEY\(flow_id\) REFERENCES data_flows \(id\)",
                "missing_cascade": " ON DELETE CASCADE",
                "missing_position_unique": r",\s+CONSTRAINT uq_flow_scenario_step_position UNIQUE \(scenario_id, position\)",
            }[defect]
            incompatible, replacements = re.subn(fragment, "", table)
            assert replacements == 1
            db.execute("DROP TABLE flow_scenario_steps")
            db.execute(incompatible)
            for col in ("scenario_id", "flow_id"):
                db.execute(
                    f"CREATE INDEX ix_flow_scenario_steps_{col} ON flow_scenario_steps({col})"
                )

    before = path.read_bytes()
    report, code = checker.check(path)
    assert path.read_bytes() == before
    assert report["actual_revision"] == checker.EXPECTED_REVISION
    assert report["sqlite_integrity"] == "ok"
    assert report["broken_foreign_key_count"] == 0
    assert not report["missing_indexes"]
    assert report["status"] == "BLOCKED" and code == 2
    assert report[field] == [detail]
