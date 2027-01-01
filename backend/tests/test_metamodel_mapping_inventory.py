"""Private operator inventory: test only with disposable SQLite and synthetic IDs."""
import importlib.util
import json
from pathlib import Path
import sqlite3
from uuid import uuid4

from alembic import command
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.main import (
    ArchitectureObject, InfrastructureItem, Relation, DataFlow, NetworkSegment,
    NetworkInterface, BusinessCategory, BusinessProcess, ProcessSystem, CmdbRecord,
)
from test_migration_copy_dry_run import _config


def _auditor():
    file = Path(__file__).resolve().parents[2] / "scripts" / "audit_metamodel_mapping.py"
    spec = importlib.util.spec_from_file_location("test_metamodel_inventory", file)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _seed(path, monkeypatch):
    url = "sqlite:///" + str(path)
    monkeypatch.setenv("DATABASE_URL", url)
    command.upgrade(_config(url), "head")
    # Same UUID in different typed registries is allowed. No name matching.
    system_id, other_id, component_id = uuid4(), uuid4(), uuid4()
    engine = create_engine(url)
    with Session(engine) as db:
        db.add_all([
            ArchitectureObject(id=system_id, kind="system", name="QA-WORK-private-name"),
            ArchitectureObject(id=other_id, kind="system", name="QA-WORK-private-name"),
            InfrastructureItem(id=system_id, system_id=system_id, kind="vm", name="QA-WORK-private-name"),
            InfrastructureItem(id=component_id, system_id=other_id, kind="service", name="QA-WORK-service"),
            NetworkSegment(id=system_id, kind="zone", name="QA-WORK-zone"),
            BusinessCategory(id=system_id, name="QA-WORK-category"),
        ])
        db.flush()
        db.add_all([
            Relation(source_id=system_id, target_id=other_id, kind="depends_on"),
            DataFlow(source_id=system_id, target_id=component_id, name="QA-WORK-flow"),
            NetworkInterface(item_id=system_id, name="QA-WORK-NIC", zone_id=system_id,
                             ip_address="192.0.2.7"),
            BusinessProcess(id=system_id, category_id=system_id, name="QA-WORK-process"),
            CmdbRecord(ci_id=f"system:{system_id}", owner="QA-WORK-owner"),
        ])
        db.flush()
        db.add(ProcessSystem(process_id=system_id, system_id=system_id, role="supporting"))
        db.commit()
    engine.dispose()
    return system_id, other_id, component_id


def test_mapping_inventory_preserves_typed_ids_without_exporting_names(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-mapping.sqlite"
    system, _, _ = _seed(path, monkeypatch)
    before = path.read_bytes()
    auditor = _auditor()
    report, status = auditor.inspect_mapping(path)
    assert status == 0, report
    assert report["status"] == "PASS" and report["read_only"]
    assert report["issues"] == {}
    assert report["tables"]["objects"]["classes"] == {"application": 2}
    assert report["tables"]["infrastructure_items"]["classes"] == {"vm": 1, "service_component": 1}
    assert report["tables"]["business_categories"]["classes"] == {"business_category": 1}
    assert report["tables"]["network_segments"]["classes"] == {"zone": 1}
    assert report["tables"]["cmdb_records"]["classes"] == {"metadata_overlay": 1}
    assert str(system) not in json.dumps(report)
    private, code = auditor.inspect_mapping(path, include_ids=True)
    assert code == 0, private
    matching = [r for r in private["private_identity_mapping"] if r["canonical_uuid"] == str(system)]
    assert {r["table"] for r in matching} == {
        "objects", "infrastructure_items", "network_segments", "business_categories", "business_processes",
    }
    assert "QA-WORK-private-name" not in json.dumps(private)
    assert "192.0.2.7" not in json.dumps(private)
    assert "QA-WORK-owner" not in json.dumps(private)
    assert path.read_bytes() == before


def test_legacy_mapping_reports_conflicts_without_creating_or_rewriting(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-mapping-drift.sqlite"
    system, other, component = _seed(path, monkeypatch)
    legacy, orphan, self_id = uuid4(), uuid4(), uuid4()
    with sqlite3.connect(path) as db:
        # Legacy kind=vm object is not automatically promoted to an IS.
        db.execute("INSERT INTO objects(id,kind,name,description,status,attributes) VALUES (?,?,?,?,?,?)",
                   (legacy.hex, "vm", "QA-WORK-legacy", "", "active", "{}"))
        db.execute("INSERT INTO relations(id,source_id,target_id,kind,description) VALUES (?,?,?,?,?)",
                   (self_id.hex, legacy.hex, legacy.hex, "depends_on", ""))
        db.execute("UPDATE network_interfaces SET vlan_id=zone_id")
        db.execute("UPDATE data_flows SET target_id=? WHERE target_id=?", (orphan.hex, component.hex))
        db.execute("UPDATE cmdb_records SET ci_id=?", (f"system:{legacy}",))
        db.execute("UPDATE process_systems SET system_id=?", (legacy.hex,))
    before = path.read_bytes()
    auditor = _auditor()
    report, code = auditor.inspect_mapping(path)
    assert code == 2 and report["status"] == "REVIEW", report
    assert report["tables"]["objects"]["classes"]["unmapped_legacy_object"] == 1
    assert report["issues"] == {
        "class_review": 1,
        "invalid_type_source_id": 1,
        "invalid_type_system_id": 1,
        "invalid_type_target_id": 1,
        "invalid_type_vlan_id": 1,
        "orphan_or_invalid_overlay_target": 1,
        "orphan_target_id": 1,
        "self_connection": 1,
    }
    assert str(legacy) not in json.dumps(report)
    private, _ = auditor.inspect_mapping(path, include_ids=True)
    original = next(row for row in private["private_identity_mapping"] if row["stored_id"] == self_id.hex)
    assert original["issues"] == ["invalid_type_source_id", "invalid_type_target_id", "self_connection"]
    assert original["references"] == {"source_id": legacy.hex, "target_id": legacy.hex}
    assert path.read_bytes() == before


def test_mapping_refuses_missing_schema_or_file(tmp_path):
    auditor = _auditor()
    missing = tmp_path / "missing.sqlite"
    assert auditor.inspect_mapping(missing)[1] == 3
    assert not missing.exists()
    with sqlite3.connect(missing) as db:
        db.execute("CREATE TABLE objects(id TEXT PRIMARY KEY)")
    before = missing.read_bytes()
    report, code = auditor.inspect_mapping(missing)
    assert code == 2 and report["status"] == "BLOCKED"
    assert report["missing_columns"] == {"objects": ["kind"]}
    assert "infrastructure_items" in report["missing_tables"]
    assert missing.read_bytes() == before


def test_mapping_distinguishes_uuid_aliases_from_cross_registry_ids_and_logical_duplicates(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-identity-duplicates.sqlite"
    system, other, _ = _seed(path, monkeypatch)
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO objects(id,kind,name,description,status,attributes) VALUES (?,?,?,?,?,?)",
                   (str(system), "system", "QA-WORK-alias", "", "active", "{}"))
        for source, target in ((system.hex, other.hex), (system.hex, other.hex), (other.hex, system.hex)):
            db.execute("INSERT INTO relations(id,source_id,target_id,kind,description) VALUES (?,?,?,?,?)",
                       (uuid4().hex, source, target, "data_flow", ""))
    before = path.read_bytes()
    report, code = _auditor().inspect_mapping(path)
    assert code == 2, report
    assert report["issues"] == {"duplicate_canonical_id": 1, "duplicate_direction": 1,
                                "legacy_exchange_not_technical_flow": 3}
    assert report["tables"]["relations"]["classes"] == {
        "logical_dependency": 1, "legacy_logical_exchange": 3,
    }
    assert path.read_bytes() == before


def test_component_hierarchy_inventory_detects_cross_system_parent_and_cycles(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-hierarchy.sqlite"
    system, other, component = _seed(path, monkeypatch)
    valid_child, valid_leaf, cross, a, b, c, tail, self_parent = (uuid4() for _ in range(8))
    # Insert historical invalid placements in a disposable copy, not through
    # the editor: its write validation already prevents these conditions.
    with sqlite3.connect(path) as db:
        for ident, owner, parent in (
            (valid_child, system, system), (valid_leaf, system, valid_child),
            (cross, system, component), (a, system, b), (b, system, c),
            (c, system, a), (tail, system, a), (self_parent, other, self_parent),
        ):
            db.execute("INSERT INTO infrastructure_items(id,system_id,parent_id,kind,name,description,details) VALUES (?,?,?,?,?,?,?)",
                       (ident.hex, owner.hex, parent.hex, "vm", "QA-WORK-private-hierarchy", "", "{}"))
    before = path.read_bytes()
    auditor = _auditor()
    report, status = auditor.inspect_mapping(path)
    assert status == 2, report
    assert report["issues"] == {"cross_system_parent": 1, "parent_cycle": 3, "self_parent": 1}
    assert "private_identity_mapping" not in report
    assert all(str(ident) not in json.dumps(report) and ident.hex not in json.dumps(report)
               for ident in (valid_child, valid_leaf, cross, a, b, c, tail, self_parent))
    private, code = auditor.inspect_mapping(path, include_ids=True)
    assert code == 2
    findings = {row["stored_id"]: row["issues"] for row in private["private_identity_mapping"]
                if row["table"] == "infrastructure_items"}
    assert findings[cross.hex] == ["cross_system_parent"]
    assert all(findings[ident.hex] == ["parent_cycle"] for ident in (a, b, c))
    assert all(findings[ident.hex] == [] for ident in (valid_child, valid_leaf, tail))
    assert findings[self_parent.hex] == ["self_parent"]
    assert path.read_bytes() == before


def test_component_hierarchy_inventory_accepts_valid_nested_tree(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-hierarchy-valid.sqlite"
    system, _, _ = _seed(path, monkeypatch)
    child, leaf = uuid4(), uuid4()
    with sqlite3.connect(path) as db:
        for ident, parent in ((child, system), (leaf, child)):
            db.execute("INSERT INTO infrastructure_items(id,system_id,parent_id,kind,name,description,details) VALUES (?,?,?,?,?,?,?)",
                       (ident.hex, system.hex, parent.hex, "vm", "QA-WORK-private-hierarchy", "", "{}"))
    before = path.read_bytes()
    report, status = _auditor().inspect_mapping(path)
    assert status == 0 and report["issues"] == {}, report
    assert path.read_bytes() == before


def test_mapping_recognizes_exact_flow_and_segment_overlay_identities(tmp_path, monkeypatch):
    path = tmp_path / "synthetic-typed-overlays.sqlite"
    system, _, _ = _seed(path, monkeypatch)
    with sqlite3.connect(path) as db:
        raw_flow = db.execute("SELECT id FROM data_flows").fetchone()[0]
        from uuid import UUID
        flow_id = UUID(raw_flow)
    engine = create_engine("sqlite:///" + str(path))
    with Session(engine) as db:
        db.add_all([CmdbRecord(ci_id=f"flow:{flow_id}"), CmdbRecord(ci_id=f"segment:{system}")])
        db.commit()
    engine.dispose()
    before = path.read_bytes()
    report, status = _auditor().inspect_mapping(path)
    assert status == 0, report
    assert report["tables"]["cmdb_records"]["count"] == 3
    assert path.read_bytes() == before
    with sqlite3.connect(path) as db:
        db.execute("UPDATE cmdb_records SET ci_id=? WHERE ci_id=?",
                   (f"flow:{system}", f"flow:{flow_id}"))
    report, status = _auditor().inspect_mapping(path)
    assert status == 2, report
    assert report["issues"] == {"orphan_or_invalid_overlay_target": 1}
