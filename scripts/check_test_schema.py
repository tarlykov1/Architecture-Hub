#!/usr/bin/env python3
"""Read-only SQLite/Alembic structure diagnostics for Architecture Hub.

Never prints records, endpoint addresses, credentials, or business data.
Never creates, stamps or modifies an existing SQLite database.

Example (test VPS, authorized operator):
  python3 scripts/check_test_schema.py --db /var/lib/architecture-hub/architecture_hub.db

Exit code 0: checked schema matches expected revision and required structures.
Exit code 2: missing/drifted schema; inspect + test migrations on a COPY.
Exit code 3: database inaccessible or unreadable.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from urllib.parse import quote

EXPECTED_REVISION = "0022_equipment_locations"
REQUIRED_TABLES: dict[str, set[str]] = {
    "objects": {"id", "kind", "name"},
    "business_processes": {"id", "category_id", "name", "description"},
    "process_systems": {"id", "process_id", "system_id"},
    "data_flows": {"id", "source_id", "target_id"},
    "flow_scenarios": {"id", "name", "process_id", "revision"},
    "flow_scenario_steps": {"id", "scenario_id", "flow_id", "position"},
    "business_process_passports": {
        "process_id", "parent_id", "owner", "participants", "result",
        "status", "revision", "updated_at",
    },
    "equipment_locations": {"id", "city", "site", "building", "room", "rack"},
    "equipment_profiles": {"asset_id", "location_id", "model", "inventory_number", "serial_number"},
    "equipment_components": {"asset_id", "component_id"},
    "technical_decision_change_plans": {"decision_id", "changes"},
    "shared_views": {"id", "layer", "name", "query", "kind", "verification", "updated_at"},
    "business_process_steps": {
        "id", "process_id", "position", "name", "description",
        "responsible", "input", "output", "system_id", "component_id",
        "flow_id", "attribute_ids",
    },
}
REQUIRED_INDEXES = {
    ("business_process_passports", "ix_business_process_passports_parent_id"),
    ("business_process_steps", "ix_business_process_steps_process_id"),
    ("business_process_steps", "ix_business_process_steps_system_id"),
    ("business_process_steps", "ix_business_process_steps_component_id"),
    ("business_process_steps", "ix_business_process_steps_flow_id"),
}


# The migration and ORM define these structures for ordered flow scenarios.
# Keep diagnostics about declared constraints separate from row violations.
SCENARIO_INDEXES = {
    "flow_scenarios": {"ix_flow_scenarios_process_id": ("process_id",)},
    "flow_scenario_steps": {
        "ix_flow_scenario_steps_scenario_id": ("scenario_id",),
        "ix_flow_scenario_steps_flow_id": ("flow_id",),
    },
}
REQUIRED_INDEXES.update((table, index) for table, indexes in SCENARIO_INDEXES.items() for index in indexes)
SCENARIO_UNIQUES = {
    "flow_scenarios": (("name",),),
    "flow_scenario_steps": (("scenario_id", "position"),),
}
SCENARIO_REFERENCES = {
    "flow_scenarios": {("process_id", "business_processes", "id", "NO ACTION", "NO ACTION")},
    "flow_scenario_steps": {
        ("scenario_id", "flow_scenarios", "id", "NO ACTION", "CASCADE"),
        ("flow_id", "data_flows", "id", "NO ACTION", "NO ACTION"),
    },
}


def check_scenario_structure(db: sqlite3.Connection, tables: set[str]) -> dict[str, list]:
    problems: dict[str, list] = {
        "incompatible_scenario_indexes": [],
        "missing_scenario_unique_keys": [],
        "missing_scenario_foreign_keys": [],
    }
    for table in sorted(SCENARIO_INDEXES.keys() & tables):
        indexes = {
            name: (unique, partial, tuple(
                column for (column,) in db.execute(
                    'SELECT name FROM pragma_index_info(?) ORDER BY seqno', (name,)
                )
            ))
            for name, unique, partial in db.execute(
                'SELECT name, "unique", partial FROM pragma_index_list(?)', (table,)
            )
        }
        for name, columns in SCENARIO_INDEXES[table].items():
            if name in indexes and indexes[name] != (0, 0, columns):
                problems["incompatible_scenario_indexes"].append((table, name))
        unique_keys = {cols for unique, partial, cols in indexes.values() if unique and not partial}
        for columns in SCENARIO_UNIQUES[table]:
            if columns not in unique_keys:
                problems["missing_scenario_unique_keys"].append((table, columns))
        declarations: dict[int, list[tuple]] = {}
        for key, target, source, target_col, on_update, on_delete in db.execute(
            'SELECT id, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?)',
            (table,),
        ):
            declarations.setdefault(key, []).append((source, target, target_col, on_update, on_delete))
        actual = {rows[0] for rows in declarations.values() if len(rows) == 1}
        for reference in sorted(SCENARIO_REFERENCES[table] - actual):
            problems["missing_scenario_foreign_keys"].append((table, *reference))
    return problems



# Tables introduced by additive migrations may already exist via create_all.
# Names/columns and foreign_key_check alone do not prove the declarations.
REGISTRY_PRIMARY_KEYS = {
    "equipment_locations": ("id",),
    "equipment_profiles": ("asset_id",),
    "equipment_components": ("asset_id", "component_id"),
    "technical_decision_change_plans": ("decision_id",),
    "shared_views": ("id",),
}
REGISTRY_NULLABLE = {"equipment_profiles": {"location_id"}}
REGISTRY_UNIQUES = {
    "equipment_locations": (("city", "site", "building", "room", "rack"),),
    "shared_views": (("layer", "name"),),
}
REGISTRY_REFERENCES = {
    "equipment_profiles": {
        ("asset_id", "network_assets", "id", "NO ACTION", "NO ACTION"),
        ("location_id", "equipment_locations", "id", "NO ACTION", "NO ACTION"),
    },
    "equipment_components": {
        ("asset_id", "network_assets", "id", "NO ACTION", "CASCADE"),
        ("component_id", "infrastructure_items", "id", "NO ACTION", "CASCADE"),
    },
    "technical_decision_change_plans": {
        ("decision_id", "technical_decisions", "id", "NO ACTION", "CASCADE"),
    },
}


def check_registry_structure(db: sqlite3.Connection, tables: set[str]) -> dict[str, list]:
    problems = {
        "incompatible_registry_primary_keys": [],
        "incompatible_registry_nullability": [],
        "missing_registry_unique_keys": [],
        "missing_registry_foreign_keys": [],
    }
    for table in sorted(REGISTRY_PRIMARY_KEYS.keys() & tables):
        columns = list(db.execute(
            'SELECT name, "notnull", pk FROM pragma_table_info(?)', (table,)
        ))
        primary = tuple(name for name, _, pk in sorted(columns, key=lambda row: row[2]) if pk)
        if primary != REGISTRY_PRIMARY_KEYS[table]:
            problems["incompatible_registry_primary_keys"].append((table, REGISTRY_PRIMARY_KEYS[table]))
        expected_nullable = REGISTRY_NULLABLE.get(table, set())
        for name, not_null, _ in columns:
            if name in REQUIRED_TABLES[table] and bool(not_null) == (name in expected_nullable):
                problems["incompatible_registry_nullability"].append((table, name))
        actual_unique = {
            tuple(column for (column,) in db.execute(
                'SELECT name FROM pragma_index_info(?) ORDER BY seqno', (index,)
            ))
            for (index,) in db.execute(
                'SELECT name FROM pragma_index_list(?) WHERE "unique"=1 AND partial=0', (table,)
            )
        }
        for key in REGISTRY_UNIQUES.get(table, ()):
            if key not in actual_unique:
                problems["missing_registry_unique_keys"].append((table, key))
        declarations: dict[int, list[tuple]] = {}
        for key, target, source, target_col, on_update, on_delete in db.execute(
            'SELECT id, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?)',
            (table,),
        ):
            declarations.setdefault(key, []).append((source, target, target_col, on_update, on_delete))
        actual = {rows[0] for rows in declarations.values() if len(rows) == 1}
        for reference in sorted(REGISTRY_REFERENCES.get(table, set()) - actual):
            problems["missing_registry_foreign_keys"].append((table, *reference))
    return problems


def check(path: Path) -> tuple[dict, int]:
    if not path.is_file():
        return {"status": "BLOCKED", "reason": "SQLite file not found"}, 3
    # Use URI read-only mode to prevent SQLite creating the database file.
    uri = "file:" + quote(str(path.resolve()), safe="/") + "?mode=ro"
    try:
        with sqlite3.connect(uri, uri=True, timeout=5) as db:
            db.execute("PRAGMA query_only=ON")
            integrity = db.execute("PRAGMA integrity_check").fetchone()[0]
            names = {
                row[0] for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                )
            }
            missing_tables = sorted(REQUIRED_TABLES.keys() - names)
            missing_columns = {}
            for table, columns in REQUIRED_TABLES.items():
                if table not in names:
                    continue
                actual = {row[1] for row in db.execute(
                    'PRAGMA table_info("' + table + '")'
                )}
                if absent := columns - actual:
                    missing_columns[table] = sorted(absent)
            missing_indexes = []
            for table, index in sorted(REQUIRED_INDEXES):
                if table not in names:
                    continue
                actual = {row[1] for row in db.execute(
                    'PRAGMA index_list("' + table + '")'
                )}
                if index not in actual:
                    missing_indexes.append(index)
            revision = None
            if "alembic_version" in names:
                versions = [row[0] for row in db.execute(
                    "SELECT version_num FROM alembic_version"
                )]
                revision = versions[0] if len(versions) == 1 else "ambiguous"
            scenario_problems = check_scenario_structure(db, names)
            registry_problems = check_registry_structure(db, names)
            # Count violations of declared relationships without changing enforcement.
            broken_references = len(db.execute("PRAGMA foreign_key_check").fetchall())
    except (sqlite3.Error, OSError) as exc:
        return {
            "status": "BLOCKED",
            "reason": "SQLite could not be inspected read-only",
            "error_type": type(exc).__name__,
        }, 3
    passed = (
        integrity == "ok"
        and revision == EXPECTED_REVISION
        and not missing_tables
        and not missing_columns
        and not missing_indexes
        and not any(scenario_problems.values())
        and not any(registry_problems.values())
        and broken_references == 0
    )
    report = {
        "status": "PASS" if passed else "BLOCKED",
        "expected_revision": EXPECTED_REVISION,
        "actual_revision": revision,
        "sqlite_integrity": "ok" if integrity == "ok" else "failed",
        "missing_tables": missing_tables,
        "missing_columns": missing_columns,
        "missing_indexes": missing_indexes,
        "broken_foreign_key_count": broken_references,
        **scenario_problems,
        **registry_problems,
    }
    if not passed:
        report["next_action"] = (
            "Verify a consistent SQLite backup and test Alembic migration on "
            "an isolated copy. Do not stamp or upgrade the live database."
        )
    return report, 0 if passed else 2


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True, help="Existing SQLite file; opened read-only")
    arguments = parser.parse_args()
    result, exit_code = check(arguments.db)
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
