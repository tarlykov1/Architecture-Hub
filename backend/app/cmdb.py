"""Read-only CMDB projection and conservative impact analysis.

The architecture register owns the configuration items. This module creates
views over existing objects instead of duplicating inventory records.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any


def ci_graph(systems: list[Any], components: list[Any], relations: list[Any],
             flows: list[Any], processes: list[Any], process_systems: list[Any]) -> dict:
    nodes: dict[str, dict] = {}
    edges: list[dict] = []

    def add_node(key: str, name: str, ci_class: str, lifecycle: str = "unknown",
                 owner: Any = None, criticality: Any = None, verified_at: Any = None):
        nodes[key] = {
            "id": key, "name": name, "ci_class": ci_class,
            "lifecycle": lifecycle, "owner": str(owner) if owner else None,
            "criticality": str(criticality) if criticality else None,
            "verified_at": str(verified_at) if verified_at else None,
            "source": "architecture_hub",
        }

    for s in systems:
        attributes = s.attributes or {}
        add_node(f"system:{s.id}", s.name, "application",
                 s.status or "unknown", attributes.get("owner"),
                 attributes.get("criticality"), attributes.get("last_verified_at"))
    for c in components:
        details = c.details or {}
        add_node(f"component:{c.id}", c.name, c.kind or "component",
                 str(details.get("lifecycle") or "unknown"),
                 details.get("owner"), details.get("criticality"),
                 details.get("last_verified_at"))
        parent = f"system:{c.system_id}"
        if parent in nodes:
            edges.append({
                "id": f"member:{c.id}", "source": f"component:{c.id}", "target": parent,
                "kind": "supports", "verified": False, "impact_candidate": True,
                "origin": "system_membership",
            })

    for p in processes:
        add_node(f"process:{p.id}", p.name, "business_process")
    for ps in process_systems:
        source, target = f"system:{ps.system_id}", f"process:{ps.process_id}"
        if source in nodes and target in nodes:
            edges.append({
                "id": f"process-system:{ps.id}", "source": source, "target": target,
                "kind": "supports_process", "verified": False,
                "impact_candidate": True, "origin": "process_system_link",
            })

    for relation in relations:
        source, target = f"system:{relation.source_id}", f"system:{relation.target_id}"
        if source not in nodes or target not in nodes:
            continue
        # A generic integration is NOT evidence of an operational dependency.
        kind = (relation.kind or "integrates_with").lower()
        impact_direction = (target, source) if kind == "depends_on" else None
        edges.append({
            "id": f"system-relation:{relation.id}",
            "source": impact_direction[0] if impact_direction else source,
            "target": impact_direction[1] if impact_direction else target,
            "kind": kind, "verified": False,
            "impact_candidate": bool(impact_direction), "origin": "architecture_relation",
        })

    for component in components:
        if component.parent_id:
            source, target = f"component:{component.id}", f"component:{component.parent_id}"
            if source in nodes and target in nodes:
                edges.append({
                    "id": f"hierarchy:{component.id}", "source": source, "target": target,
                    "kind": "part_of", "verified": False,
                    "impact_candidate": False, "origin": "component_hierarchy",
                })

    for flow in flows:
        source, target = f"component:{flow.source_id}", f"component:{flow.target_id}"
        if source in nodes and target in nodes:
            edges.append({
                "id": f"flow:{flow.id}", "source": source, "target": target,
                "kind": "supplies_data_to", "verified": flow.verification == "verified",
                "impact_candidate": True, "origin": "data_flow", "name": flow.name,
                "protocol": flow.protocol or None, "port": flow.port or None,
                "verification": flow.verification or "draft",
            })

    return {"nodes": sorted(nodes.values(), key=lambda x: (x["ci_class"], x["name"], x["id"])),
            "edges": sorted(edges, key=lambda x: x["id"])}


def potential_impact(graph: dict, ci_id: str, depth: int = 3,
                     direction: str = "downstream") -> dict:
    """Trace explicit candidate dependencies in the selected direction.

    Results are POTENTIAL impact, not confirmed incidents or health states.
    Cycles are excluded. Shortest path wins; among equally short paths prefer
    the one with every edge explicitly verified. The returned evidence is the
    selected path, not proof that all alternative paths are known.
    """
    if direction not in {"downstream", "upstream"}:
        raise ValueError("Invalid impact direction")
    node_by_id = {node["id"]: node for node in graph["nodes"]}
    if ci_id not in node_by_id:
        raise KeyError(ci_id)
    adjacency = defaultdict(list)
    for edge in graph["edges"]:
        if edge["impact_candidate"]:
            start, end = ((edge["target"], edge["source"]) if direction == "upstream"
                          else (edge["source"], edge["target"]))
            adjacency[start].append((end, edge))
    for group in adjacency.values():
        group.sort(key=lambda pair: (pair[0], pair[1]["id"]))

    def evidence(edge):
        return {
            "id": edge["id"], "kind": edge["kind"],
            "origin": edge.get("origin", "unknown"),
            "source": edge["source"], "target": edge["target"],
            "source_name": node_by_id[edge["source"]]["name"],
            "target_name": node_by_id[edge["target"]]["name"],
            "name": edge.get("name"),
            "verified": bool(edge["verified"]),
            "verification": edge.get("verification") or ("verified" if edge["verified"] else "unverified"),
        }

    visited = {ci_id}
    frontier = [(ci_id, [ci_id], [], True)]
    affected = []
    for distance in range(1, depth + 1):
        next_level = {}
        for current, path, edges, fully_verified in frontier:
            for target, edge in adjacency[current]:
                if target in visited:
                    continue
                route = path + [target]
                via = edges + [evidence(edge)]
                verified = fully_verified and bool(edge["verified"])
                old = next_level.get(target)
                if old is None or (verified and not old[3]):
                    next_level[target] = (target, route, via, verified)
        frontier = list(next_level.values())
        if not frontier:
            break
        for target, route, via, verified in frontier:
            visited.add(target)
            affected.append({
                "node": node_by_id[target], "depth": distance,
                "path": route, "relations": [edge["kind"] for edge in via],
                "path_edges": via,
                "confidence": "known_relation" if verified else "requires_verification",
            })
    return {
        "root": node_by_id[ci_id], "depth": depth, "direction": direction,
        "affected": affected, "count": len(affected),
        "disclaimer": "Потенциальное влияние по зарегистрированным связям; не подтверждает отказ и не заменяет анализ критичности и отказоустойчивости.",
    }


# Declarative CMDB class policies. Existing unknown kinds remain visible and are
# never reclassified silently. This catalog does not mutate inventory data.
SEGMENT_KINDS = {"zone", "vlan", "vrf"}
NETWORK_SEGMENT_CI_CLASS = "network_segment"
FLOW_CI_CLASS = "technical_flow"

CI_CLASSES = [
    {"id": "application", "label": "Информационная система", "layer": "application",
     "required": ["owner", "technical_owner", "criticality", "lifecycle"]},
    {"id": "vm", "label": "Виртуальная машина", "layer": "infrastructure",
     "required": ["technical_owner", "criticality", "lifecycle"]},
    {"id": "database", "label": "База данных", "layer": "platform",
     "required": ["technical_owner", "criticality", "lifecycle"]},
    {"id": "service", "label": "Сервис", "layer": "application",
     "required": ["owner", "technical_owner", "criticality", "lifecycle"]},
    {"id": "container", "label": "Контейнер", "layer": "platform",
     "required": ["technical_owner", "lifecycle"]},
    {"id": "host", "label": "Физический хост", "layer": "infrastructure",
     "required": ["technical_owner", "lifecycle"]},
    {"id": "business_process", "label": "Бизнес-процесс", "layer": "business",
     "required": ["owner", "criticality", "lifecycle"]},
    {"id": FLOW_CI_CLASS, "label": "Технический поток данных", "layer": "data",
     "required": ["owner", "technical_owner", "criticality", "lifecycle"]},
    {"id": NETWORK_SEGMENT_CI_CLASS, "label": "Сетевой сегмент", "layer": "network",
     "required": ["technical_owner", "criticality", "lifecycle"]},
]

LIFECYCLE_STATES = ["planned", "active", "maintenance", "retired"]
LIFECYCLE_TRANSITIONS = {
    "unknown": set(LIFECYCLE_STATES),
    "planned": {"planned", "active", "retired"},
    "active": {"active", "maintenance", "retired"},
    "maintenance": {"maintenance", "active", "retired"},
    "retired": {"retired"},  # Recommissioning requires a new change process.
}
CRITICALITY_LEVELS = ["unknown", "low", "medium", "high", "critical"]
VERIFICATION_STATES = ["unverified", "assumed", "verified"]
