"""Declared ordered network paths in an isolated technical-decision plan.

A hop is a reference to a registered asset/segment or a proposed segment.
It is not a discovered route and never writes FlowNetworkHop records.
"""
from __future__ import annotations

import json
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter
from sqlalchemy import select
from sqlalchemy.orm import Session


class PlannedHop(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["asset", "segment"]
    id: UUID
    notes: str = Field(default="", max_length=2000)
    verification: Literal["draft", "assumed", "verified"] = "draft"


PATH_ADAPTER = TypeAdapter(list[PlannedHop])


def encode_path(hops: list[PlannedHop]) -> str:
    return json.dumps([h.model_dump(mode="json") for h in hops],
                      ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def decode_path(value: str) -> list[PlannedHop]:
    if len(value) > 400000:
        raise ValueError("Declared path is too large")
    hops = PATH_ADAPTER.validate_json(value)
    if len(hops) > 100:
        raise ValueError("A planned path may contain at most 100 hops")
    if len({(h.kind, h.id) for h in hops}) != len(hops):
        raise ValueError("Each network object can occur once in the declared path")
    return hops


def path_snapshot(flow_id: UUID, db: Session) -> dict[str, str] | None:
    from .main import DataFlow, FlowNetworkHop, InfrastructureItem
    flow = db.get(DataFlow, flow_id)
    if flow is None:
        return None
    source, target = db.get(InfrastructureItem, flow.source_id), db.get(InfrastructureItem, flow.target_id)
    if source is None or target is None:
        return None
    rows = db.scalars(select(FlowNetworkHop).where(
        FlowNetworkHop.flow_id == flow_id
    ).order_by(FlowNetworkHop.position, FlowNetworkHop.id)).all()
    # Do not silently normalize ambiguous or corrupt legacy data.
    if any((row.asset_id is None) == (row.segment_id is None) for row in rows) or (
            [row.position for row in rows] != list(range(len(rows)))):
        return None
    try:
        hops = [PlannedHop(kind="asset" if row.asset_id else "segment",
                           id=row.asset_id or row.segment_id, notes=row.notes or "",
                           verification=row.verification) for row in rows]
        encoded = encode_path(hops)
        decode_path(encoded)
    except ValueError:
        return None
    return {"name": flow.name, "source_id": str(flow.source_id),
            "target_id": str(flow.target_id), "source_system_id": str(source.system_id),
            "target_system_id": str(target.system_id), "hops": encoded}


def eligible_flow_paths(system_id: UUID, db: Session) -> list[dict]:
    from .main import DataFlow, InfrastructureItem, NetworkAsset, NetworkSegment
    local = set(db.scalars(select(InfrastructureItem.id).where(
        InfrastructureItem.system_id == system_id)))
    flows = db.scalars(select(DataFlow).where(
        DataFlow.source_id.in_(local) | DataFlow.target_id.in_(local)
    ).order_by(DataFlow.name, DataFlow.id)).all()
    results = []
    for flow in flows:
        snapshot = path_snapshot(flow.id, db)
        if snapshot is None:
            continue
        options = []
        for hop in decode_path(snapshot["hops"]):
            item = db.get(NetworkAsset if hop.kind == "asset" else NetworkSegment, hop.id)
            if item is None:
                break
            options.append({"id": str(hop.id), "kind": hop.kind, "name": item.name})
        else:
            results.append({"id": str(flow.id), **snapshot, "options": options})
    return results


def validate_planned_paths(row, changes: list[dict], db: Session, proposed_vms=None, *, materialize=False) -> None:
    from .main import DataFlow, InfrastructureItem, NetworkAsset, NetworkSegment
    from .decision_change_plans import eligible_segments, read_staged
    paths = [c for c in changes if c["kind"] == "flow_path"]
    if not paths:
        return
    local = set(db.scalars(select(InfrastructureItem.id).where(
        InfrastructureItem.system_id == row.system_id)))
    registered_segments = {s.id for s in eligible_segments(row.system_id, db)}
    proposed = {UUID(c["id"]) for c in changes if c["kind"] == "new_segment"}
    retired = {UUID(c["id"]) for c in changes if c["kind"] == "segment" and c["action"] == "remove"}
    flow_changes = {c["id"]: c for c in changes if c["kind"] == "flow"}
    vm_rows = (row.proposed_vms or []) if proposed_vms is None else proposed_vms
    def get(item, key):
        return item[key] if isinstance(item, dict) else getattr(item, key)
    project_owners = {str(get(vm, "id")): str(get(vm, "system_id")) for vm in vm_rows}
    removed_vms = {c["id"] for c in changes if c["kind"] == "vm" and c["action"] == "remove"}
    originals = {c["id"]: c for c in read_staged(row, db) if c["kind"] == "flow_path"} if materialize else {}
    for change in paths:
        flow_id = UUID(change["id"])
        flow = db.get(DataFlow, flow_id)
        before = path_snapshot(flow_id, db)
        if not flow or not ({flow.source_id, flow.target_id} & local) or before is None:
            raise HTTPException(422, "Only readable declared paths of flows touching the selected IS can be planned")
        # Bind the planned route to the effective directed endpoints and their
        # exact owners, including project UUIDs. Never accept client snapshots.
        flow_plan = flow_changes.get(change["id"])
        if flow_plan and flow_plan["action"] == "remove":
            raise HTTPException(422, "A removed flow cannot have a planned declared path")
        effective = flow_plan["after"] if flow_plan else before
        endpoint_facts = {}
        for side in ("source", "target"):
            ident = str(UUID(effective[side + "_id"]))
            if ident in removed_vms:
                raise HTTPException(422, "A declared path cannot reference a removed endpoint")
            owner = project_owners.get(ident)
            if owner is None:
                item = db.get(InfrastructureItem, UUID(ident))
                if item is None:
                    raise HTTPException(422, "Unknown endpoint of the planned declared path")
                owner = str(item.system_id)
                previous = originals.get(change["id"], {}).get("after", {})
                if previous.get(side + "_id") == ident and previous.get(side + "_system_id") != owner:
                    raise HTTPException(409, "The registered planned endpoint owner changed")
            endpoint_facts.update({side + "_id": ident, side + "_system_id": owner})
        if endpoint_facts["source_id"] == endpoint_facts["target_id"]:
            raise HTTPException(422, "A declared path requires distinct endpoints")
        if materialize:
            change["after"].update(endpoint_facts)
        elif any(change["after"].get(key) != value for key, value in endpoint_facts.items()):
            raise HTTPException(409, "The planned path endpoint or owner changed")
        if change["after"] == before:
            raise HTTPException(422, "The declared path and endpoints are unchanged")
        previous = {(h.kind, h.id) for h in decode_path(before["hops"])}
        for hop in decode_path(change["after"]["hops"]):
            if hop.kind == "asset":
                if ("asset", hop.id) not in previous or db.get(NetworkAsset, hop.id) is None:
                    raise HTTPException(422, "Only registered assets already declared in this flow path can be retained")
            else:
                if hop.id in retired:
                    raise HTTPException(422, "A planned path still references a segment staged for removal")
                if hop.id not in proposed and (
                        hop.id not in registered_segments and ("segment", hop.id) not in previous or
                        db.get(NetworkSegment, hop.id) is None):
                    raise HTTPException(422, "Choose an eligible registered or proposed segment")


def path_detached(changes: list[dict], flow_id: UUID, segment_id: UUID) -> bool:
    change = next((c for c in changes if c["kind"] == "flow_path" and c["id"] == str(flow_id)), None)
    return bool(change and all(h.kind != "segment" or h.id != segment_id
                               for h in decode_path(change["after"]["hops"])))
