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


def validate_planned_paths(row, changes: list[dict], db: Session) -> None:
    from .main import DataFlow, InfrastructureItem, NetworkAsset, NetworkSegment
    from .decision_change_plans import eligible_segments
    paths = [c for c in changes if c["kind"] == "flow_path"]
    if not paths:
        return
    local = set(db.scalars(select(InfrastructureItem.id).where(
        InfrastructureItem.system_id == row.system_id)))
    registered_segments = {s.id for s in eligible_segments(row.system_id, db)}
    proposed = {UUID(c["id"]) for c in changes if c["kind"] == "new_segment"}
    retired = {UUID(c["id"]) for c in changes if c["kind"] == "segment" and c["action"] == "remove"}
    flow_changes = {c["id"]: c for c in changes if c["kind"] == "flow"}
    for change in paths:
        flow_id = UUID(change["id"])
        flow = db.get(DataFlow, flow_id)
        before = path_snapshot(flow_id, db)
        if not flow or not ({flow.source_id, flow.target_id} & local) or before is None:
            raise HTTPException(422, "Only readable declared paths of flows touching the selected IS can be planned")
        # A path is bound to the endpoints. Explicitly separate endpoint
        # rewiring from path editing until both can be reconciled together.
        flow_plan = flow_changes.get(change["id"])
        if flow_plan and (flow_plan["action"] == "remove" or
                any(flow_plan["after"].get(key) != before[key] for key in ("source_id", "target_id"))):
            raise HTTPException(422, "Complete flow endpoint changes separately before editing its declared path")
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
