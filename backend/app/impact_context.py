"""Explain the operational context of selected CMDB paths, without inferring new edges."""
from collections import defaultdict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from .access import ROLE_ACCESS
from .main import (BusinessProcess, DataAttribute, DataFlow,
                   FlowDataUse, FlowNetworkHop, NetworkAsset, NetworkInterface,
                   NetworkSegment)
from .process_passports import ProcessStep


def _ids(values, prefix):
    return {UUID(value[len(prefix):]) for value in values if value.startswith(prefix)}


def _rows(db, model, column, keys):
    # Avoid exceeding the SQLite bind variable limit on a wide/deep graph.
    keys = sorted(set(keys), key=str)
    return [row for start in range(0, len(keys), 250)
            for row in db.scalars(select(model).where(column.in_(keys[start:start+250]))) ]


def _index(db, model, keys):
    return {row.id: row for row in _rows(db, model, model.id, keys)}


def build_impact_context(db: Session, result: dict, role: str | None) -> dict:
    """Only explicit records linked to the chosen paths or their reached CIs.
    No adjacency expansion or assertion of real reachability/impact.
    """
    def allowed(layer):
        return role is None or ROLE_ACCESS.get(role, {}).get(layer) in ("read", "write")

    scopes = {layer: "available" if allowed(layer) else "restricted"
              for layer in ("business", "infrastructure", "flows", "networks")}
    root = result["root"]
    nodes = {root["id"]: root, **{row["node"]["id"]: row["node"] for row in result["affected"]}}
    selected_edges = {edge["id"]: edge for row in result["affected"] for edge in row["path_edges"]}
    component_ids = _ids(nodes, "component:")
    system_ids = _ids(nodes, "system:")
    process_ids = _ids(nodes, "process:")
    flow_ids = _ids(selected_edges, "flow:") if allowed("flows") else set()
    gaps = []
    def gap(code, ref):
        gaps.append({"code": code, "ref": ref})

    # Risk indicators are facts about visible records, not a severity score.
    for ci_id, node in sorted(nodes.items()):
        if ci_id.startswith("component:") and not allowed("infrastructure"):
            continue
        if ci_id.startswith("process:") and not allowed("business"):
            continue
        if node.get("criticality") in ("high", "critical"):
            gap("registered_high_criticality", ci_id)
        elif not node.get("criticality") or node["criticality"] == "unknown":
            gap("criticality_unknown", ci_id)
    for edge_id, edge in sorted(selected_edges.items()):
        if edge["origin"] == "data_flow" and not allowed("flows"):
            continue
        if edge["origin"] == "process_system_link" and not allowed("business"):
            continue
        if edge["origin"] == "system_membership" and not allowed("infrastructure"):
            continue
        if not edge["verified"]:
            gap("dependency_unverified", edge_id)

    flows = []
    data_uses = []
    process_evidence = defaultdict(list)
    if allowed("business"):
        for process in process_ids:
            process_evidence[process].append({"kind": "dependency_path", "ref": "process:"+str(process)})
    if allowed("flows"):
        flow_rows = _index(db, DataFlow, flow_ids)
        uses = [row for row in _rows(db, FlowDataUse, FlowDataUse.flow_id, flow_ids)
                if allowed("business") or row.process_id is None]
        attributes = _index(db, DataAttribute, [row.attribute_id for row in uses])
        grouped = defaultdict(list)
        for use in sorted(uses, key=lambda row: (str(row.flow_id), str(row.id))):
            attr = attributes.get(use.attribute_id)
            if not attr:
                gap("attribute_missing", "flow-use:"+str(use.id))
                continue
            entry = {"id": str(use.id), "flow_id": str(use.flow_id),
                     "attribute_id": str(attr.id), "code": attr.code, "name": attr.name,
                     "sensitivity": attr.sensitivity, "data_type": attr.data_type,
                     "process_id": str(use.process_id) if use.process_id else None,
                     "consumer_system_id": str(use.consumer_system_id) if use.consumer_system_id else None,
                     "verification": use.verification}
            data_uses.append(entry)
            grouped[use.flow_id].append(entry)
            if use.verification != "verified":
                gap("attribute_mapping_unverified", "flow-use:"+str(use.id))
            if use.process_id and allowed("business"):
                process_evidence[use.process_id].append({"kind": "flow_context", "ref": "flow-use:"+str(use.id),
                                                        "flow_id": str(use.flow_id)})
        for flow_id in sorted(flow_ids, key=str):
            flow = flow_rows.get(flow_id)
            if not flow:
                gap("flow_missing", "flow:"+str(flow_id))
                continue
            flows.append({"id": str(flow.id), "name": flow.name, "source_id": str(flow.source_id),
                          "target_id": str(flow.target_id), "protocol": flow.protocol or None,
                          "port": flow.port or None, "security": flow.security or None,
                          "verification": flow.verification or "draft"})
            if not flow.protocol:
                gap("flow_protocol_unknown", "flow:"+str(flow_id))
            if not flow.security or flow.security == "unknown":
                gap("flow_protection_unknown", "flow:"+str(flow_id))
            if not grouped[flow_id]:
                gap("visible_attribute_mapping_missing", "flow:"+str(flow_id))

    # Process steps are explicit use references. They are reported as context,
    # not additional edges traversable by the CMDB dependency graph.
    if allowed("business"):
        steps = {step.id: step for step in _rows(db, ProcessStep, ProcessStep.system_id, system_ids)}
        if allowed("infrastructure"):
            steps.update({step.id: step for step in _rows(db, ProcessStep, ProcessStep.component_id, component_ids)})
        if allowed("flows"):
            steps.update({step.id: step for step in _rows(db, ProcessStep, ProcessStep.flow_id, flow_ids)})
        for step in sorted(steps.values(), key=lambda row: str(row.id)):
            matched = []
            if step.system_id in system_ids:
                matched.append("system:"+str(step.system_id))
            if allowed("infrastructure") and step.component_id in component_ids:
                matched.append("component:"+str(step.component_id))
            if allowed("flows") and step.flow_id in flow_ids:
                matched.append("flow:"+str(step.flow_id))
            if matched:
                process_evidence[step.process_id].append({"kind":"process_step", "ref":"step:"+str(step.id),
                                                          "name":step.name, "matched":matched})
    processes = []
    for process_id, process in sorted(_index(db, BusinessProcess, process_evidence.keys()).items(), key=lambda item: str(item[0])):
        processes.append({"id":str(process_id), "name":process.name,
                          "evidence":process_evidence[process_id]})

    services = [{"id":node_id, "name":node["name"], "criticality":node.get("criticality"),
                 "source":node.get("source","architecture_hub")}
                for node_id,node in sorted(nodes.items())
                if node["ci_class"]=="service" and allowed("infrastructure")]

    interfaces, hops = [], []
    if allowed("networks") and allowed("infrastructure"):
        nics = _rows(db, NetworkInterface, NetworkInterface.item_id, component_ids)
        segments = _index(db, NetworkSegment, [ident for nic in nics
                          for ident in (nic.zone_id,nic.vlan_id,nic.vrf_id) if ident])
        grouped = defaultdict(list)
        for nic in sorted(nics, key=lambda row: str(row.id)):
            refs = []
            for slot, ident in (("zone",nic.zone_id),("vlan",nic.vlan_id),("vrf",nic.vrf_id)):
                segment = segments.get(ident)
                if segment:
                    refs.append({"id":str(segment.id),"name":segment.name,"kind":segment.kind,
                                 "slot":slot,"verification":segment.verification})
            interfaces.append({"id":str(nic.id),"component_id":str(nic.item_id),"name":nic.name,"segments":refs})
            grouped[nic.item_id].append(nic.id)
        for ident in sorted(component_ids, key=str):
            if not grouped[ident]:
                gap("interface_not_registered","component:"+str(ident))
    if allowed("networks") and allowed("flows"):
        network_hops = _rows(db, FlowNetworkHop, FlowNetworkHop.flow_id, flow_ids)
        assets = _index(db, NetworkAsset, [hop.asset_id for hop in network_hops if hop.asset_id])
        segments = _index(db, NetworkSegment, [hop.segment_id for hop in network_hops if hop.segment_id])
        grouped = defaultdict(list)
        for hop in sorted(network_hops,key=lambda row:(str(row.flow_id),row.position,str(row.id))):
            obj = assets.get(hop.asset_id) or segments.get(hop.segment_id)
            if not obj:
                gap("declared_hop_missing","hop:"+str(hop.id))
                continue
            hops.append({"id":str(hop.id),"flow_id":str(hop.flow_id),"position":hop.position,
                         "object_id":str(obj.id),"object_kind":"asset" if hop.asset_id else "segment",
                         "name":obj.name,"kind":obj.kind,"verification":hop.verification,
                         "object_verification":obj.verification})
            grouped[hop.flow_id].append(hop.id)
            if hop.verification!="verified" or obj.verification!="verified":
                gap("declared_hop_unverified","hop:"+str(hop.id))
        for ident in sorted(flow_ids,key=str):
            if not grouped[ident]:
                gap("network_path_not_registered","flow:"+str(ident))
    return {"root_id":root["id"], "depth":result["depth"], "direction":result["direction"],
            "scope":scopes, "flows":flows, "data_uses":data_uses, "processes":processes,
            "services":services, "interfaces":interfaces, "declared_hops":hops, "gaps":gaps,
            "disclaimer":"Контекст показанных кратчайших путей и непосредственно связанных записей. "
                         "Альтернативные маршруты, физическая доступность и фактический отказ не проверялись. "
                         "Пустые или закрытые разделы не доказывают отсутствие зависимостей."}
