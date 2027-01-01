#!/usr/bin/env python3
"""Read-only inventory of legacy identities and references on a SQLite snapshot.

Default JSON contains only counts and fixed diagnostic categories. --include-ids
is for an authorized local operator's private report; never publish that output
to public CI or chat. No names, descriptions, addresses or credentials are read.
No migration, repair, row rewrite or identity matching by name is performed.
"""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import sqlite3
from urllib.parse import quote
from uuid import UUID


TABLE_COLUMNS = {
    "objects": ("id", "kind"),
    "infrastructure_items": ("id", "kind", "system_id", "parent_id"),
    "relations": ("id", "kind", "source_id", "target_id"),
    "data_flows": ("id", "source_id", "target_id"),
    "network_segments": ("id", "kind"),
    "network_interfaces": ("id", "item_id", "zone_id", "vlan_id", "vrf_id"),
    "business_categories": ("id",),
    "business_processes": ("id", "category_id"),
    "process_systems": ("id", "process_id", "system_id"),
    "cmdb_records": ("ci_id",),
}
# These are projections of current persisted classes, not inferred capability,
# ITService, IPPrefix, physical routing or deployment facts.
COMPONENT_CLASSES = {
    "vm": "vm", "host": "host", "database": "database",
    "service": "service_component", "container": "container",
}
SEGMENT_CLASSES = {"zone": "zone", "vlan": "vlan", "vrf": "vrf"}
RELATION_CLASSES = {
    "integrates_with": "logical_integration", "depends_on": "logical_dependency",
    "data_flow": "legacy_logical_exchange",
}
FIXED_CLASSES = {
    "data_flows": "technical_flow", "network_interfaces": "network_interface",
    "business_categories": "business_category", "business_processes": "business_process",
    "process_systems": "process_system_link", "cmdb_records": "metadata_overlay",
}
PREFIX_TABLE = {"system": "objects", "component": "infrastructure_items", "process": "business_processes",
                "flow": "data_flows", "segment": "network_segments"}


def _uuid(value) -> str | None:
    try:
        return str(UUID(value))
    except (ValueError, TypeError, AttributeError):
        return None


def _multi_node_parent_cycles(components: dict) -> set:
    """Identify exact members of each stored multi-node parent cycle.

    Walk each functional-graph path once, following raw stored references.
    Self-parent and dangling references have separate diagnostics; tails
    leading to a cycle are not themselves cycle members.
    """
    visited, cyclic = set(), set()
    for start in components:
        path, indexes = [], {}
        key = start
        while key in components and key not in visited:
            if key in indexes:
                cycle = path[indexes[key]:]
                if len(cycle) > 1:
                    cyclic.update(cycle)
                break
            indexes[key] = len(path)
            path.append(key)
            key = components[key]["parent_id"]
        visited.update(path)
    return cyclic


def inspect_mapping(path: Path, include_ids: bool = False) -> tuple[dict, int]:
    if not path.is_file():
        return {"status": "BLOCKED", "reason": "SQLite snapshot not found"}, 3
    uri = "file:" + quote(str(path.resolve()), safe="/") + "?mode=ro"
    try:
        with sqlite3.connect(uri, uri=True, timeout=5) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            # All table reads belong to one consistent SQLite read transaction.
            db.execute("BEGIN")
            existing = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            missing = sorted(TABLE_COLUMNS.keys() - existing)
            missing_columns = {}
            rows = {}
            for table, columns in TABLE_COLUMNS.items():
                if table not in existing:
                    continue
                actual = {r[0] for r in db.execute("SELECT name FROM pragma_table_info(?)", (table,))}
                if absent := set(columns) - actual:
                    missing_columns[table] = sorted(absent)
                    continue
                fields = ", ".join(f'"{c}"' for c in columns)
                rows[table] = list(db.execute(f'SELECT {fields} FROM "{table}" ORDER BY "{columns[0]}" COLLATE BINARY'))
            if missing or missing_columns:
                return {"status": "BLOCKED", "missing_tables": missing,
                        "missing_columns": missing_columns, "read_only": True}, 2
    except (sqlite3.Error, OSError):
        return {"status": "BLOCKED", "reason": "SQLite snapshot could not be read"}, 3

    by_id = {table: {row[columns[0]]: row for row in rows[table]}
             for table, columns in TABLE_COLUMNS.items()}
    systems = {key for key, row in by_id["objects"].items() if row["kind"] == "system"}
    component_rows = by_id["infrastructure_items"]
    parent_cycles = _multi_node_parent_cycles(component_rows)
    cmdb_ids = {}
    stats = {}
    details = []
    issues = Counter()
    seen_canonical = set()
    seen_relations = set()
    for table, entries in rows.items():
        classes = Counter()
        for row in entries:
            raw_id = row[TABLE_COLUMNS[table][0]]
            kind = row["kind"] if "kind" in row.keys() else None
            if table == "objects":
                mapped = "application" if kind == "system" else "unmapped_legacy_object"
            elif table == "infrastructure_items":
                mapped = COMPONENT_CLASSES.get(kind, "component_kind_requires_review")
            elif table == "network_segments":
                mapped = SEGMENT_CLASSES.get(kind, "unmapped_segment")
            elif table == "relations":
                mapped = RELATION_CLASSES.get(kind, "unmapped_relation")
            else:
                mapped = FIXED_CLASSES[table]
            classes[mapped] += 1
            findings = set()

            def ref(column, target, *, nullable=False, required_kind=None):
                key = row[column]
                if key is None and nullable:
                    return
                actual = by_id[target].get(key)
                if actual is None:
                    findings.add("orphan_" + column)
                elif required_kind is not None and actual["kind"] != required_kind:
                    findings.add("invalid_type_" + column)

            canonical_id = _uuid(raw_id) if table != "cmdb_records" else None
            if table != "cmdb_records":
                if canonical_id is None:
                    findings.add("invalid_uuid")
                else:
                    # Same UUID in different tables is not a duplicate.
                    identity = (table, canonical_id)
                    if identity in seen_canonical:
                        findings.add("duplicate_canonical_id")
                    seen_canonical.add(identity)
            if mapped in {"unmapped_legacy_object", "unmapped_relation", "unmapped_segment",
                          "component_kind_requires_review"}:
                findings.add("class_review")
            if table == "infrastructure_items":
                ref("system_id", "objects", required_kind="system")
                ref("parent_id", "infrastructure_items", nullable=True)
                if row["parent_id"] == raw_id:
                    findings.add("self_parent")
                parent = component_rows.get(row["parent_id"])
                if parent is not None and parent["system_id"] != row["system_id"]:
                    findings.add("cross_system_parent")
                if raw_id in parent_cycles:
                    findings.add("parent_cycle")
            elif table == "relations":
                ref("source_id", "objects", required_kind="system")
                ref("target_id", "objects", required_kind="system")
                if row["source_id"] == row["target_id"]:
                    findings.add("self_connection")
                signature = (kind, row["source_id"], row["target_id"])
                if signature in seen_relations:
                    findings.add("duplicate_direction")
                seen_relations.add(signature)
                if kind == "data_flow":
                    findings.add("legacy_exchange_not_technical_flow")
            elif table == "data_flows":
                ref("source_id", "infrastructure_items")
                ref("target_id", "infrastructure_items")
                if row["source_id"] == row["target_id"]:
                    findings.add("self_connection")
            elif table == "network_interfaces":
                ref("item_id", "infrastructure_items")
                for segment in ("zone", "vlan", "vrf"):
                    ref(segment + "_id", "network_segments", nullable=True, required_kind=segment)
            elif table == "business_processes":
                ref("category_id", "business_categories")
            elif table == "process_systems":
                ref("process_id", "business_processes")
                ref("system_id", "objects", required_kind="system")
            elif table == "cmdb_records":
                prefix, _, tail = raw_id.partition(":") if isinstance(raw_id, str) else ("", "", "")
                parsed = _uuid(tail)
                target = PREFIX_TABLE.get(prefix)
                if not target or not parsed or raw_id != f"{prefix}:{parsed}":
                    findings.add("invalid_overlay_identity")
                elif raw_id not in cmdb_ids:
                    findings.add("orphan_or_invalid_overlay_target")
            # Build exact canonical CMDB keys for subsequent overlay rows.
            if canonical_id and ((table == "objects" and raw_id in systems) or
                                 table in {"infrastructure_items", "business_processes", "data_flows"} or
                                 (table == "network_segments" and kind in SEGMENT_CLASSES)):
                prefix = next(key for key, value in PREFIX_TABLE.items() if value == table)
                cmdb_ids[f"{prefix}:{canonical_id}"] = True
            for finding in findings:
                issues[finding] += 1
            if include_ids:
                details.append({"table": table, "stored_id": raw_id, "canonical_uuid": canonical_id,
                                "stored_kind": kind, "mapping": mapped, "issues": sorted(findings),
                                "references": {col: row[col] for col in TABLE_COLUMNS[table][1:]
                                               if col != "kind"}})
        stats[table] = {"count": len(entries), "classes": dict(sorted(classes.items()))}
    report = {"status": "REVIEW" if issues else "PASS", "read_only": True,
              "tables": stats, "issues": dict(sorted(issues.items())),
              "scope": "identity_and_selected_reference_inventory_not_full_model_acceptance"}
    if include_ids:
        report["private_identity_mapping"] = details
    return report, 2 if issues else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--include-ids", action="store_true", help="Private operator report only")
    args = parser.parse_args()
    report, status = inspect_mapping(args.db, args.include_ids)
    print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
    return status


if __name__ == "__main__":
    raise SystemExit(main())
