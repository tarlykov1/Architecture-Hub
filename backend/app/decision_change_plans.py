"""Isolated plans for registered objects and proposed business links.

All edits stay in the decision change-plan JSON until a separate,
explicitly verified implementation workflow. Publishing an approved decision
never updates registered infrastructure or flow records.
"""
from __future__ import annotations

from typing import Any, Callable, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import JSON, ForeignKey, Uuid, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .main import Base
from .decision_flow_paths import decode_path, encode_path, path_snapshot, path_detached, validate_planned_paths


class DecisionChangePlan(Base):
    """Separate additive table: safe if server skipped altering old decision table."""
    __tablename__ = "technical_decision_change_plans"
    decision_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("technical_decisions.id", ondelete="CASCADE"),
        primary_key=True)
    changes: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)


def read_staged(row: Any, db: Session) -> list[dict[str, Any]]:
    plan = db.get(DecisionChangePlan, row.id)
    return list(plan.changes or []) if plan else []


def write_staged(row: Any, changes: list[dict[str, Any]], db: Session) -> None:
    plan = db.get(DecisionChangePlan, row.id)
    if plan is None:
        db.add(DecisionChangePlan(decision_id=row.id, changes=changes))
    else:
        plan.changes = changes
    db.flush()


SYSTEM_FIELDS = frozenset({"name", "description"})
NEW_SEGMENT_FIELDS = frozenset({"name", "kind", "description"})
NEW_NIC_FIELDS = frozenset({"name", "item_id", "ip_address", "zone_id", "vlan_id", "vrf_id"})
NIC_FIELDS = NEW_NIC_FIELDS - {"item_id"}
NEW_ARCHITECTURE_KINDS = frozenset({"new_system", "new_segment", "new_nic"})
SEGMENT_FIELDS = frozenset({"name", "description"})
VM_FIELDS = frozenset({"name", "kind", "description", "environment"})
FLOW_FIELDS = frozenset({
    "name", "source_id", "target_id", "data_description",
    "protocol", "port", "security", "schedule", "verification",
})
LENGTHS = {
    "name": 250, "kind": 60, "description": 4000, "environment": 120,
    "data_description": 4000, "protocol": 80, "port": 80,
    "security": 80, "schedule": 160, "verification": 30,
    "source_id": 40, "target_id": 40, "role": 100,
    "item_id": 40, "ip_address": 120, "zone_id": 40, "vlan_id": 40, "vrf_id": 40,
}


class ProjectNetworkGeometry(BaseModel):
    """Presentation only; never included in the before/after network passport."""
    model_config = ConfigDict(extra="forbid")
    x: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    y: float = Field(ge=-100000, le=100000, allow_inf_nan=False)
    width: float = Field(ge=140, le=10000, allow_inf_nan=False)
    height: float = Field(ge=90, le=10000, allow_inf_nan=False)


class ExistingChangeInput(BaseModel):
    """Client sends desired changes; the backend owns original fact snapshots."""
    model_config = ConfigDict(extra="forbid")
    kind: Literal["system", "vm", "flow", "segment", "business_link", "new_business_link", "new_system", "new_segment", "new_nic", "nic", "flow_path"]
    action: Literal["update", "remove", "create"]
    id: UUID
    fields: dict[str, str] = Field(default_factory=dict, max_length=10)
    # Snapshots are read-only echo fields; clients cannot decide what is true.
    before: dict[str, str] | None = None
    after: dict[str, str] | None = None
    impacts: list[str] | None = None
    geometry: ProjectNetworkGeometry | None = None

    @model_validator(mode="after")
    def validate_fields(self):
        if self.geometry is not None and self.kind != "new_segment":
            raise ValueError("Geometry is only valid for a project network frame")
        allowed = {
            "system": SYSTEM_FIELDS, "vm": VM_FIELDS,
            "flow": FLOW_FIELDS, "segment": SEGMENT_FIELDS, "business_link": {"role"},
            "new_business_link": {"role"}, "new_system": SYSTEM_FIELDS, "new_segment": NEW_SEGMENT_FIELDS,
            "new_nic": NEW_NIC_FIELDS, "nic": NIC_FIELDS, "flow_path": {"hops"},
        }[self.kind]
        if (self.kind == "new_business_link" or self.kind in NEW_ARCHITECTURE_KINDS) != (self.action == "create"):
            raise ValueError("Create requires a proposed object or business link")
        if self.kind == "flow_path" and (self.action != "update" or set(self.fields) != {"hops"}):
            raise ValueError("A declared path plan requires the ordered hops")
        if self.kind == "new_business_link" and set(self.fields) != {"role"}:
            raise ValueError("Choose a role for the proposed business link")
        if self.kind == "new_nic":
            if not {"name", "item_id"}.issubset(self.fields):
                raise ValueError("Choose a component and interface name")
            for field in ("ip_address", "zone_id", "vlan_id", "vrf_id"):
                self.fields.setdefault(field, "")
            if not any(self.fields[key] for key in ("zone_id", "vlan_id", "vrf_id")):
                raise ValueError("Choose at least one network segment")
        elif self.kind in NEW_ARCHITECTURE_KINDS:
            required = {"name", "kind"} if self.kind == "new_segment" else {"name"}
            if not required.issubset(self.fields):
                raise ValueError("Choose a name and, for a network, a segment type")
            if "description" not in self.fields:
                self.fields["description"] = ""
        if self.kind == "business_link" and self.action == "remove":
            raise ValueError("Business link removal is not supported in a decision draft")
        if self.kind == "system" and self.action == "remove":
            raise ValueError("Information system removal is not supported in a decision draft")
        if self.action == "remove" and self.fields:
            raise ValueError("Removal must not include update fields")
        if self.action == "update" and not self.fields:
            raise ValueError("Choose at least one property to update")
        for key, value in self.fields.items():
            if key not in allowed:
                raise ValueError("Unsupported property for this architecture object")
            if self.kind == "flow_path" and key == "hops":
                self.fields[key] = encode_path(decode_path(value))
                continue
            limit = (100 if self.kind in {"new_nic", "nic"} and key == "name" else
                     2000 if self.kind in {"segment", "new_segment"} and key == "description" else LENGTHS[key])
            if not isinstance(value, str) or len(value) > limit:
                raise ValueError("Invalid architecture property length")
            if key == "role":
                if not value.strip() or any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
                    raise ValueError("Business link role must be nonblank single-line text")
                self.fields[key] = value.strip()
            if key == "name":
                if not value.strip():
                    raise ValueError("Architecture object name must not be empty")
                if self.kind in NEW_ARCHITECTURE_KINDS or self.kind in {"nic", "segment"}:
                    if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
                        raise ValueError("Proposed name must be single-line text")
                    self.fields[key] = value.strip()
            if key == "kind" and value not in ({"zone", "vrf", "vlan"} if self.kind == "new_segment" else {"vm", "server", "host"}):
                raise ValueError("Invalid architecture object kind")
            if self.kind == "flow" and key in {"source_id", "target_id"}:
                self.fields[key] = str(UUID(value))
            if self.kind in {"new_nic", "nic"} and key in {"item_id", "zone_id", "vlan_id", "vrf_id"}:
                if value or key == "item_id":
                    self.fields[key] = str(UUID(value))
            if self.kind in {"new_nic", "nic"} and key == "ip_address":
                self.fields[key] = value.strip()
            if key == "verification" and value not in {"draft", "assumed", "verified"}:
                raise ValueError("Invalid verification state")
        return self


def eligible_segments(system_id: UUID, db: Session):
    """Only explicit, correctly typed references on the selected system's NICs."""
    from .main import InfrastructureItem, NetworkInterface, NetworkSegment
    from sqlalchemy import and_, or_
    return db.scalars(select(NetworkSegment).join(
        NetworkInterface, or_(
            and_(NetworkSegment.kind == "zone", NetworkInterface.zone_id == NetworkSegment.id),
            and_(NetworkSegment.kind == "vlan", NetworkInterface.vlan_id == NetworkSegment.id),
            and_(NetworkSegment.kind == "vrf", NetworkInterface.vrf_id == NetworkSegment.id),
        ),
    ).join(InfrastructureItem, InfrastructureItem.id == NetworkInterface.item_id).where(
        InfrastructureItem.system_id == system_id
    ).distinct().order_by(NetworkSegment.kind, NetworkSegment.name)).all()


def segment_lifecycle_change(change: ExistingChangeInput | dict) -> bool:
    if isinstance(change, dict):
        return change["kind"] == "segment" and (change["action"] == "remove" or "name" in change["fields"])
    return change.kind == "segment" and (change.action == "remove" or "name" in change.fields)


def segment_references(segment_id: UUID, db: Session):
    from .main import FlowNetworkHop, NetworkInterface
    interfaces = db.scalars(select(NetworkInterface).where(
        (NetworkInterface.zone_id == segment_id) | (NetworkInterface.vlan_id == segment_id) |
        (NetworkInterface.vrf_id == segment_id)
    )).all()
    hops = db.scalars(select(FlowNetworkHop).where(FlowNetworkHop.segment_id == segment_id)).all()
    return interfaces, hops


def segment_lifecycle_options(system_id: UUID, segment_id: UUID, db: Session,
                              changes: list[dict] | None = None) -> tuple[bool, bool]:
    """Only a locally referenced, exclusive segment. Never reveal other consumers."""
    from .main import DataFlow, InfrastructureItem
    interfaces, hops = segment_references(segment_id, db)
    local = set(db.scalars(select(InfrastructureItem.id).where(InfrastructureItem.system_id == system_id)))
    if not interfaces or any(nic.item_id not in local for nic in interfaces):
        return False, False
    for hop in hops:
        flow = db.get(DataFlow, hop.flow_id)
        # Cross-system or unknown path ownership is not proven exclusive.
        if flow is None or flow.source_id not in local or flow.target_id not in local:
            return False, False
    # Only an explicit staged ordered path removing this reference qualifies.
    return True, all(path_detached(changes or [], hop.flow_id, segment_id) for hop in hops)


def validate_segment_lifecycle(row: Any, changes: list[dict], db: Session) -> None:
    """Check explicit dependencies against the entire desired plan, not geometry."""
    from .main import NetworkSegment
    lifecycle = [change for change in changes if segment_lifecycle_change(change)]
    if not lifecycle:
        return
    nic_plan = {change["id"]: change for change in changes if change["kind"] == "nic"}
    network_fields = ("zone_id", "vrf_id", "vlan_id")
    current = db.scalars(select(NetworkSegment)).all()
    new_names = [change["after"]["name"].strip().casefold() for change in changes if change["kind"] == "new_segment"]
    renamed = set()
    for change in lifecycle:
        ident = change["id"]
        can_rename, can_remove = segment_lifecycle_options(row.system_id, UUID(ident), db, changes)
        if not can_rename:
            raise HTTPException(422, "Segment lifecycle requires exclusive scope of the selected IS")
        if change["action"] == "update":
            name = change["after"]["name"].strip().casefold()
            if any(str(segment.id) != ident and segment.name.strip().casefold() == name for segment in current):
                raise HTTPException(409, "The intended segment name already exists")
            if name in renamed or name in new_names:
                raise HTTPException(422, "Duplicate intended segment name in the decision")
            renamed.add(name)
            continue
        if not can_remove:
            raise HTTPException(422, "Declared flow paths still reference this segment; stage removal from every declared path first")
        interfaces, _ = segment_references(UUID(ident), db)
        for nic in interfaces:
            plan = nic_plan.get(str(nic.id))
            if plan is None or (plan["action"] != "remove" and
                    any(plan["after"].get(key) == ident for key in network_fields)):
                raise HTTPException(422, "Stage removal or reassignment of every interface referencing this segment first")
        if any(change["kind"] in {"nic", "new_nic"} and change.get("after") and
               any(change["after"].get(key) == ident for key in network_fields) for change in changes):
            raise HTTPException(422, "A planned interface still references the segment staged for removal")


def eligible_nics(system_id: UUID, db: Session):
    from .main import InfrastructureItem, NetworkInterface
    return db.scalars(select(NetworkInterface).join(
        InfrastructureItem, InfrastructureItem.id == NetworkInterface.item_id
    ).where(InfrastructureItem.system_id == system_id).order_by(
        InfrastructureItem.name, NetworkInterface.name, NetworkInterface.id
    )).all()

def eligible_business_links(system_id: UUID, db: Session):
    from .main import BusinessProcess, ProcessSystem
    return db.execute(select(ProcessSystem, BusinessProcess.name).join(
        BusinessProcess, BusinessProcess.id == ProcessSystem.process_id
    ).where(ProcessSystem.system_id == system_id).order_by(BusinessProcess.name, ProcessSystem.id)).all()


def eligible_business_processes(system_id: UUID, db: Session):
    from .main import BusinessProcess, ProcessSystem
    linked = select(ProcessSystem.process_id).where(ProcessSystem.system_id == system_id)
    return db.scalars(select(BusinessProcess).where(
        BusinessProcess.id.not_in(linked)
    ).order_by(BusinessProcess.name, BusinessProcess.id)).all()


def proposed_business_link(system_id: UUID, process_id: UUID, role: str, db: Session):
    # The proposal ID is the canonical process ID; the system is always
    # derived from the decision, never supplied by a client snapshot.
    from .main import ArchitectureObject, BusinessProcess, ProcessSystem
    process = db.get(BusinessProcess, process_id)
    system = db.get(ArchitectureObject, system_id)
    if process is None or system is None or system.kind != "system":
        raise HTTPException(422, "Выберите действующий бизнес-процесс и ИС")
    present = db.scalar(select(ProcessSystem.id).where(
        ProcessSystem.process_id == process_id, ProcessSystem.system_id == system_id
    ).limit(1))
    if present is not None:
        raise HTTPException(409, "Связь этой ИС с бизнес-процессом уже есть в реестре")
    return {"name": process.name, "process_id": str(process.id),
            "system_id": str(system_id), "role": role}


def new_architecture_id_exists(kind: str, item_id: UUID, db: Session) -> bool:
    from .main import ArchitectureObject, NetworkSegment, NetworkInterface, InfrastructureItem, DataFlow
    if kind == "new_nic":
        return any(db.get(model, item_id) is not None for model in (NetworkInterface, ArchitectureObject, NetworkSegment, InfrastructureItem, DataFlow))
    return db.get(ArchitectureObject if kind == "new_system" else NetworkSegment, item_id) is not None


def snapshot(kind: str, item_id: UUID, db: Session) -> dict[str, str] | None:
    from .main import ArchitectureObject, BusinessProcess, InfrastructureItem, DataFlow, NetworkSegment, NetworkInterface, ProcessSystem
    if kind == "flow_path":
        return path_snapshot(item_id, db)
    if kind == "nic":
        item = db.get(NetworkInterface, item_id)
        return {key: str(getattr(item, key) or "") for key in sorted(NEW_NIC_FIELDS)} if item else None
    if kind == "business_link":
        link = db.get(ProcessSystem, item_id)
        process = db.get(BusinessProcess, link.process_id) if link else None
        if link is None or process is None:
            return None
        return {"name": process.name, "process_id": str(process.id),
                "system_id": str(link.system_id), "role": link.role}
    if kind == "segment":
        item = db.get(NetworkSegment, item_id)
        if item is None:
            return None
        return {"name": item.name, "kind": item.kind,
                "description": item.description or "", "verification": item.verification}
    if kind == "system":
        item = db.get(ArchitectureObject, item_id)
        if item is None or item.kind != "system":
            return None
        return {"name": item.name, "description": item.description or ""}
    if kind == "vm":
        item = db.get(InfrastructureItem, item_id)
        if item is None:
            return None
        return {
            "name": item.name, "kind": item.kind,
            "description": item.description or "",
            "environment": str((item.details or {}).get("environment") or ""),
        }
    flow = db.get(DataFlow, item_id)
    if flow is None:
        return None
    return {
        "name": flow.name, "source_id": str(flow.source_id),
        "target_id": str(flow.target_id),
        "protocol": flow.protocol or "", "port": flow.port or "",
        "data_description": flow.data_description or "",
        "security": flow.security or "", "schedule": flow.schedule or "",
        "verification": flow.verification or "",
    }


def linked_business_impacts(kind: str, item_id: UUID, db: Session) -> list[str]:
    """Expose affected documented processes/scenarios without inventing traffic."""
    if kind == "business_link":
        link = snapshot(kind, item_id, db)
        return ["БП: " + link["name"]] if link else []
    if kind == "segment":
        return []  # This is a description, not a connectivity or traffic claim.
    if kind == "nic":
        # Flows name components, not NICs. These are review candidates, not
        # evidence that a specific flow uses the interface or its segments.
        from .main import DataFlow, NetworkInterface
        nic = db.get(NetworkInterface, item_id)
        if nic is None:
            return []
        names = db.scalars(select(DataFlow.name).where(
            (DataFlow.source_id == nic.item_id) | (DataFlow.target_id == nic.item_id)
        )).all()
        return sorted({"Поток (проверить связность): " + name for name in names})
    from .main import BusinessProcess, DataAttribute, FlowDataUse, ProcessSystem
    from .process_passports import ProcessStep
    from .flow_scenarios import FlowScenario, FlowScenarioStep
    impact: set[str] = set()
    if kind == "system":
        names = db.scalars(select(BusinessProcess.name).join(
            ProcessSystem, ProcessSystem.process_id == BusinessProcess.id
        ).where(ProcessSystem.system_id == item_id)).all()
        return sorted({"БП: " + name for name in names})
    if kind == "vm":
        steps = db.scalars(select(ProcessStep).where(
            ProcessStep.component_id == item_id
        )).all()
        sequences = []
    else:
        steps = db.scalars(select(ProcessStep).where(
            ProcessStep.flow_id == item_id
        )).all()
        sequences = db.scalars(select(FlowScenarioStep).where(
            FlowScenarioStep.flow_id == item_id
        )).all()
    for step in steps:
        process = db.get(BusinessProcess, step.process_id)
        if process:
            impact.add("БП: " + process.name + " / " + step.name)
    for step in sequences:
        scenario = db.get(FlowScenario, step.scenario_id)
        if scenario:
            impact.add("Сценарий обмена: " + scenario.name)
    if kind in {"flow", "flow_path"}:
        for use in db.scalars(select(FlowDataUse).where(
            FlowDataUse.flow_id == item_id
        )).all():
            attribute = db.get(DataAttribute, use.attribute_id)
            if attribute:
                context = db.get(BusinessProcess, use.process_id) if use.process_id else None
                impact.add("Атрибут данных: " + attribute.code +
                           (" · БП: " + context.name if context else ""))
    return sorted(impact)


def validate_planned_nics(row: Any, changes: list[dict], proposed_vms: list[Any], db: Session) -> None:
    """Check all proposed NIC dependencies together, including legacy partial updates."""
    from .main import InfrastructureItem, NetworkInterface, require_distinct_interface_name, _require_valid_interface_ip
    nics = [change for change in changes if change["kind"] in {"new_nic", "nic"}]
    retired = {change["id"] for change in changes if change["kind"] == "vm" and change["action"] == "remove"}
    removed_nics = {change["id"] for change in nics if change["kind"] == "nic" and change["action"] == "remove"}
    if retired and db.scalar(select(NetworkInterface.id).where(
            NetworkInterface.item_id.in_([UUID(ident) for ident in retired]),
            NetworkInterface.id.not_in([UUID(ident) for ident in removed_nics])).limit(1)) is not None:
        raise HTTPException(422, "Stage all existing NIC removals before removing a component")
    if not nics:
        return
    def prop_id(item):
        return str(item["id"] if isinstance(item, dict) else item.id)
    proposed = {prop_id(item) for item in proposed_vms}
    networks = {change["id"]: change["after"]["kind"] for change in changes if change["kind"] == "new_segment"}
    eligible = {str(item.id): item.kind for item in eligible_segments(row.system_id, db)}
    names = set()
    for change in nics:
        existing_nic = change["kind"] == "nic"
        if existing_nic:
            before = change["before"]
            item = db.get(InfrastructureItem, UUID(before["item_id"]))
            if item is None or item.system_id != row.system_id:
                raise HTTPException(422, "Choose an existing NIC of the selected IS")
            if change["action"] == "remove":
                continue
        fields = change["after"]
        owner = fields["item_id"]
        if owner in retired:
            raise HTTPException(422, "Proposed NIC references a component staged for removal")
        if owner not in proposed:
            item = db.get(InfrastructureItem, UUID(owner))
            if item is None or item.system_id != row.system_id:
                raise HTTPException(422, "Choose a component in the selected IS or this proposal")
            # Preserve a historical duplicate only when the existing name is
            # not being changed; do not allow a new or renamed NIC to reuse it.
            if not existing_nic or fields["name"].strip().casefold() != before["name"].strip().casefold():
                require_distinct_interface_name(db, item.id, fields["name"], UUID(change["id"]) if existing_nic else None)
        key = owner, fields["name"].strip().casefold()
        if key in names:
            raise HTTPException(422, "Duplicate planned interface name on the same component")
        names.add(key)
        _require_valid_interface_ip(fields["ip_address"])
        for field in ("zone_id", "vlan_id", "vrf_id"):
            value = fields[field]
            if not value:
                continue
            if (networks.get(value) if value in networks else eligible.get(value)) != field.removesuffix("_id"):
                raise HTTPException(422, "Choose a matching segment in this proposal or the selected IS")


def compare_registered_change(
    row: Any, changes: list[ExistingChangeInput], db: Session,
    proposed_vms: list[Any] | None = None,
    proposed_flows: list[Any] | None = None,
) -> list[dict[str, Any]]:
    """Check scope and dependencies, return server-authored diff snapshots."""
    from .main import (
        InfrastructureItem, DataFlow, NetworkInterface, SystemTechnology,
        _require_valid_flow_port,
    )
    keys = [(c.kind, c.id) for c in changes]
    if len(set(keys)) != len(keys):
        raise HTTPException(422, "Duplicate change for the same existing object")
    existing = {
        (str(c["kind"]), str(c["id"])): c
        for c in read_staged(row, db) if isinstance(c, dict)
    }
    local = set(db.scalars(select(InfrastructureItem.id).where(
        InfrastructureItem.system_id == row.system_id
    )).all())
    pending_delete_vms = {c.id for c in changes if c.kind == "vm" and c.action == "remove"}
    pending_delete_flows = {c.id for c in changes if c.kind == "flow" and c.action == "remove"}
    pending_delete_nics = {c.id for c in changes if c.kind == "nic" and c.action == "remove"}
    proposed_vm_rows = proposed_vms if proposed_vms is not None else (row.proposed_vms or [])
    proposed_flow_rows = proposed_flows if proposed_flows is not None else (row.proposed_flows or [])
    def get_field(record: Any, key: str):
        return record[key] if isinstance(record, dict) else getattr(record, key)
    proposed_ids = {UUID(str(get_field(vm, "id"))) for vm in proposed_vm_rows}
    segment_ids = {s.id for s in eligible_segments(row.system_id, db)} if any(
        c.kind == "segment" for c in changes
    ) else set()
    new_object_ids = [change.id for change in changes if change.kind in NEW_ARCHITECTURE_KINDS]
    flow_ids = {UUID(str(get_field(flow, "id"))) for flow in proposed_flow_rows}
    if (len(new_object_ids) != len(set(new_object_ids))
            or set(new_object_ids) & (proposed_ids | flow_ids | {c.id for c in changes if c.kind not in NEW_ARCHITECTURE_KINDS})):
        raise HTTPException(422, "Proposed object IDs must be distinct from other draft objects")
    output: list[dict[str, Any]] = []
    for change in changes:
        if change.kind in NEW_ARCHITECTURE_KINDS:
            if new_architecture_id_exists(change.kind, change.id, db):
                raise HTTPException(409, "Proposed object ID already exists in the live register")
            entry = {"kind": change.kind, "id": str(change.id), "action": "create",
                     "fields": change.fields, "before": {}, "after": dict(change.fields), "impacts": []}
            if change.kind == "new_segment":
                # Older clients omit geometry; retain it. Explicit null resets
                # only the presentation, including undo to a default position.
                if "geometry" in change.model_fields_set:
                    geometry = change.geometry.model_dump(mode="json") if change.geometry is not None else None
                else:
                    geometry = existing.get((change.kind, str(change.id)), {}).get("geometry")
                if geometry is not None:
                    entry["geometry"] = geometry
            output.append(entry)
            continue
        if change.kind == "new_business_link":
            after = proposed_business_link(row.system_id, change.id, change.fields["role"], db)
            output.append({
                "kind": change.kind, "id": str(change.id), "action": "create",
                "fields": change.fields, "before": {}, "after": after,
                "impacts": ["БП: " + after["name"]],
            })
            continue
        if change.kind == "segment" and change.id not in segment_ids:
            if (change.kind, str(change.id)) in existing:
                raise HTTPException(409, "Network segment is no longer linked to selected system interfaces")
            raise HTTPException(422, "Only segments on selected system interfaces can be modified")
        before = snapshot(change.kind, change.id, db)
        original = existing.get((change.kind, str(change.id)))
        if change.kind == "business_link" and (before is None or before["system_id"] != str(row.system_id)):
            if original:
                raise HTTPException(409, "Business link is no longer bound to the selected system")
            raise HTTPException(422, "Only business links of the selected system can be modified")
        if before is None:
            raise HTTPException(422, "Referenced existing architecture object not found")
        if original and original.get("before") != before:
            raise HTTPException(409, "Registered architecture changed since the edit was staged")
        if change.kind == "system":
            if change.id != row.system_id:
                raise HTTPException(422, "Only the selected information system can be modified")
        elif change.kind == "nic":
            if UUID(before["item_id"]) not in local:
                raise HTTPException(422, "Only existing NICs of the selected IS can be modified")
        elif change.kind in ("segment", "business_link"):
            pass  # Scope and field restrictions were checked above.
        elif change.kind == "vm":
            if change.id not in local:
                raise HTTPException(422, "Only existing VMs of the selected IS can be modified")
            if change.action == "remove":
                if db.scalar(select(InfrastructureItem.id).where(
                    InfrastructureItem.parent_id == change.id
                )) is not None:
                    raise HTTPException(422, "Unlink child components before proposing VM removal")
                if db.scalar(select(NetworkInterface.id).where(
                    NetworkInterface.item_id == change.id,
                    NetworkInterface.id.not_in(pending_delete_nics)
                ).limit(1)) is not None:
                    raise HTTPException(422, "Unlink interfaces before proposing VM removal")
                if db.scalar(select(SystemTechnology.id).where(
                    SystemTechnology.component_id == change.id
                )) is not None:
                    raise HTTPException(422, "Unlink technology inventory before proposing VM removal")
                attached = set(db.scalars(select(DataFlow.id).where(
                    (DataFlow.source_id == change.id) |
                    (DataFlow.target_id == change.id)
                )).all())
                # A VM can be retired only when every connected flow is
                # explicitly removed OR rerouted to another surviving endpoint.
                # This is a *proposed* topology, not a live network mutation.
                unresolved = []
                for flow_id in attached - pending_delete_flows:
                    rewire = next((planned for planned in changes
                                   if planned.kind == "flow" and
                                      planned.id == flow_id and
                                      planned.action == "update"), None)
                    original_flow = db.get(DataFlow, flow_id)
                    if not rewire or not original_flow:
                        unresolved.append(flow_id)
                        continue
                    source = rewire.fields.get("source_id", str(original_flow.source_id))
                    target = rewire.fields.get("target_id", str(original_flow.target_id))
                    if str(change.id) in {source, target}:
                        unresolved.append(flow_id)
                if unresolved:
                    raise HTTPException(422, "Stage deletion or rerouting of connected flows before VM removal")
                for proposed in proposed_flow_rows:
                    if str(change.id) in {str(get_field(proposed, "source_id")), str(get_field(proposed, "target_id"))}:
                        raise HTTPException(422, "A proposed flow still references the removed VM")
        elif change.kind == "flow_path":
            # Validated across all changes once authoritative snapshots exist.
            pass
        else:
            flow = db.get(DataFlow, change.id)
            if flow is None or not ({flow.source_id, flow.target_id} & local):
                raise HTTPException(422, "Only flows touching the selected IS can be modified")
            if change.action == "update":
                start = change.fields.get("source_id", before["source_id"])
                end = change.fields.get("target_id", before["target_id"])
                try:
                    source, target = UUID(start), UUID(end)
                except ValueError as exc:
                    raise HTTPException(422, "Invalid proposed flow endpoint ID") from exc
                endpoints = local | proposed_ids
                for endpoint in (source, target):
                    if endpoint not in proposed_ids and db.get(InfrastructureItem, endpoint) is None:
                        raise HTTPException(422, "Unknown proposed flow endpoint")
                if source == target:
                    raise HTTPException(422, "Flow source and target must be different")
                if source not in endpoints and target not in endpoints:
                    raise HTTPException(422, "Edited flow must remain connected to the selected IS")
                if source in pending_delete_vms or target in pending_delete_vms:
                    raise HTTPException(422, "Edited flow references a VM staged for removal")
                _require_valid_flow_port(change.fields.get("port", before["port"]))
        after = {**before, **change.fields} if change.action == "update" else None
        if change.action == "update" and after == before and change.kind != "flow_path":
            raise HTTPException(422, "The staged edit does not change any registered property")
        output.append({
            "kind": change.kind, "id": str(change.id), "action": change.action,
            "fields": change.fields, "before": before, "after": after,
            "impacts": linked_business_impacts(change.kind, change.id, db),
        })
    validate_planned_nics(row, output, proposed_vm_rows, db)
    validate_planned_paths(row, output, db, proposed_vm_rows, materialize=True)
    validate_segment_lifecycle(row, output, db)
    return output


def staged_architecture_stale(row: Any, db: Session) -> bool:
    """Read-only drift check, also shown on existing decision cards."""
    changes = read_staged(row, db)
    try:
        validate_planned_nics(row, changes, row.proposed_vms or [], db)
        validate_planned_paths(row, changes, db)
        validate_segment_lifecycle(row, changes, db)
    except HTTPException:
        return True
    segment_ids = {s.id for s in eligible_segments(row.system_id, db)} if any(
        c["kind"] == "segment" for c in changes
    ) else set()
    for changed in changes:
        item_id = UUID(str(changed["id"]))
        if changed["kind"] in NEW_ARCHITECTURE_KINDS:
            if new_architecture_id_exists(changed["kind"], item_id, db):
                return True
            continue
        if changed["kind"] == "new_business_link":
            try:
                after = proposed_business_link(row.system_id, item_id, changed["fields"]["role"], db)
            except HTTPException:
                return True
            if after != changed.get("after"):
                return True
            continue
        if changed["kind"] == "segment" and item_id not in segment_ids:
            return True
        if snapshot(changed["kind"], item_id, db) != changed.get("before"):
            return True
        if changed.get("impacts") is not None and linked_business_impacts(
            changed["kind"], item_id, db
        ) != changed["impacts"]:
            return True
    return False


def verify_staged_architecture(row: Any, db: Session) -> None:
    """Stop review or publication when any approved fact is stale."""
    if staged_architecture_stale(row, db):
        raise HTTPException(
            409,
            "Business dependencies or original architecture changed. "
            "Rework the proposal before approval or publication",
        )


# Compare existing objects by canonical ID, and proposed business links by
# their canonical process/system pair. Never match new VMs/flows by name.
RECONCILIATION_KINDS = {
    "system": ("systems", SYSTEM_FIELDS),
    "vm": ("infrastructure", VM_FIELDS),
    "flow": ("flows", FLOW_FIELDS),
    "flow_path": ("flows", frozenset({"hops"})),
    "segment": ("networks", SEGMENT_FIELDS),
    "nic": ("networks", NIC_FIELDS),
    "business_link": ("business", frozenset({"role"})),
}


def reconcile_created_business_link(change, system_id: UUID, db: Session) -> dict[str, Any]:
    from .main import ArchitectureObject, BusinessProcess, ProcessSystem

    process_id = UUID(change["id"])
    planned = change["after"]
    # No names or arbitrary live IDs are needed. Multiple matches are
    # ambiguous even when the roles happen to agree.
    roles = db.scalars(select(ProcessSystem.role).join(
        BusinessProcess, BusinessProcess.id == ProcessSystem.process_id
    ).join(
        ArchitectureObject, ArchitectureObject.id == ProcessSystem.system_id
    ).where(
        ProcessSystem.process_id == process_id, ProcessSystem.system_id == system_id,
        ArchitectureObject.kind == "system",
    ).limit(2)).all()
    result = (
        "missing_link" if not roles
        else "ambiguous_link" if len(roles) > 1
        else "matches" if roles[0] == planned["role"]
        else "differs"
    )
    return {
        "kind": "new_business_link", "id": change["id"], "name": planned["name"],
        "action": "create", "result": result,
        "fields": [{
            "key": "role", "before": None, "planned": planned["role"],
            "actual": roles[0] if len(roles) == 1 else None,
        }],
    }


def reconcile_existing_changes(row: Any, db: Session, can_read: Callable[[str], bool],
                               new_checks: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    checks = []
    proposed_ids = {str(item["id"]) for item in row.proposed_vms}
    # An existing flow still has its canonical flow ID. Its intended endpoint,
    # however, may be a project UUID. Translate only a fully verified explicit
    # component correspondence, never a name match or raw project UUID.
    mapped_endpoints = {str(check["id"]): str(check["actual_id"])
                        for check in (new_checks or [])
                        if check["kind"] == "vm" and check["result"] == "matches"
                        and check.get("actual_id")}
    hidden = {str(item["id"]) for item in row.proposed_vms
              if not can_read("systems") and str(item["system_id"]) != str(row.system_id)}
    staged = read_staged(row, db)
    declared_segments = {change["id"] for change in staged if change["kind"] == "new_segment"}
    declared_systems = {change["id"] for change in staged if change["kind"] == "new_system"}
    mapped_systems = {check["id"]: check["actual_id"] for check in (new_checks or [])
                      if check["kind"] == "new_system" and check["result"] == "matches" and check.get("actual_id")}
    mapped_segments = {check["id"]: check["actual_id"] for check in (new_checks or [])
                       if check["kind"] == "new_segment" and check["result"] == "matches" and check.get("actual_id")}
    for change in staged:
        if change["kind"] == "flow_path" and not all(can_read(layer) for layer in ("systems", "infrastructure", "networks", "flows")):
            continue
        if change["kind"] == "nic" and not all(can_read(layer) for layer in ("systems", "infrastructure", "networks")):
            continue
        if segment_lifecycle_change(change) and not all(can_read(layer) for layer in ("systems", "infrastructure", "networks", "flows")):
            continue
        if change["kind"] == "flow" and hidden.intersection(
                str((change.get("after") or {}).get(key, "")) for key in ("source_id", "target_id")):
            continue
        if change["kind"] == "new_business_link":
            if change["action"] == "create" and can_read("business"):
                checks.append(reconcile_created_business_link(change, row.system_id, db))
            continue
        spec = RECONCILIATION_KINDS.get(change["kind"])
        if spec is None or not can_read(spec[0]):
            continue
        action = change["action"]
        if action not in ("update", "remove"):
            continue
        fields = sorted(spec[1].intersection(change["fields"]))
        if action == "update" and not fields:
            continue
        current = snapshot(change["kind"], UUID(change["id"]), db)
        before, after = change["before"], dict(change["after"] or {})
        segment_refs_remain = False
        if segment_lifecycle_change(change):
            if action == "update":
                fields = sorted(before)
            else:
                interfaces, hops = segment_references(UUID(change["id"]), db)
                segment_refs_remain = bool(interfaces or hops)
        unresolved = False
        wrong_nic_owner = False
        if change["kind"] == "nic":
            from .main import InfrastructureItem, NetworkSegment
            owner = db.get(InfrastructureItem, UUID(before["item_id"]))
            wrong_nic_owner = current is not None and (current["item_id"] != before["item_id"] or
                                                      owner is None or owner.system_id != row.system_id)
            if wrong_nic_owner:
                # Presence is known, but never expose another owner's fields.
                current = None
            if action == "update":
                fields = sorted(NEW_NIC_FIELDS)
                for key in ("zone_id", "vlan_id", "vrf_id"):
                    value = after[key]
                    if not value:
                        continue
                    resolved = mapped_segments.get(value) if value in declared_segments else value
                    segment = db.get(NetworkSegment, UUID(resolved)) if resolved else None
                    if not segment or segment.kind != key.removesuffix("_id"):
                        unresolved = True
                    else:
                        after[key] = resolved
        if change["kind"] == "flow_path":
            fields = ["hops", "source_id", "target_id", "source_system_id", "target_system_id"]
            hops = decode_path(after["hops"])
            for index, hop in enumerate(hops):
                if hop.kind == "segment" and str(hop.id) in declared_segments:
                    resolved = mapped_segments.get(str(hop.id))
                    if resolved is None:
                        unresolved = True
                    else:
                        hops[index] = hop.model_copy(update={"id": UUID(resolved)})
            if len({(hop.kind, hop.id) for hop in hops}) != len(hops):
                unresolved = True
            after["hops"] = encode_path(hops)
            unresolved_pair = False
            for side in ("source", "target"):
                endpoint, owner = side + "_id", side + "_system_id"
                if after[endpoint] in proposed_ids:
                    resolved = mapped_endpoints.get(after[endpoint])
                    if resolved is None:
                        unresolved = unresolved_pair = True
                    else:
                        after[endpoint] = resolved
                if after[owner] in declared_systems:
                    resolved = mapped_systems.get(after[owner])
                    if resolved is None:
                        unresolved = unresolved_pair = True
                    else:
                        after[owner] = resolved
            endpoint_keys = ("source_id", "target_id", "source_system_id", "target_system_id")
            # Permit the original route or the exact resolved planned pair.
            # A third-party rewire is not evidence for this decision, and its
            # hop details must not be exposed as the route under review.
            if current is not None and not (all(current[k] == before[k] for k in endpoint_keys) or
                    (not unresolved_pair and all(current[k] == after[k] for k in endpoint_keys))):
                current = None
        if change["kind"] == "flow" and action == "update":
            for endpoint in ("source_id", "target_id"):
                if endpoint not in fields or after.get(endpoint) not in proposed_ids:
                    continue
                resolved = mapped_endpoints.get(after[endpoint])
                if resolved is None:
                    unresolved = True
                else:
                    after[endpoint] = resolved
        match = (
            ("absent" if current is None and not wrong_nic_owner and not segment_refs_remain else "present") if action == "remove"
            else "missing" if current is None
            else "unresolved_endpoint" if unresolved
            else "matches" if all(current[k] == after[k] for k in fields)
            else "unchanged" if all(current[k] == before[k] for k in fields)
            else "differs"
        )
        checks.append({
            "kind": change["kind"], "id": change["id"], "name": before["name"],
            "action": action, "result": match,
            "fields": [{
                "key": k, "before": before[k], "planned": after[k],
                "actual": current[k] if current is not None else None,
            } for k in fields] if action == "update" else [],
        })
    return checks


class ProposalMapping(BaseModel):
    """Explicit selection of a canonical register ID, never a name match."""
    model_config = ConfigDict(extra="forbid")
    kind: Literal["vm", "flow", "new_system", "new_segment", "new_nic"]
    proposal_id: UUID
    actual_id: UUID


def normalize_proposal_mappings(row: Any, db: Session, mappings: list[ProposalMapping]) -> list[dict[str, str]]:
    expected = {(kind, str(proposal["id"])) for kind, proposals in
                (("vm", row.proposed_vms), ("flow", row.proposed_flows)) for proposal in proposals}
    staged = read_staged(row, db)
    expected.update((change["kind"], change["id"]) for change in staged
                    if change["kind"] in NEW_ARCHITECTURE_KINDS)
    existing = {(change["kind"], change["id"]) for change in staged}
    existing.add(("new_system", str(row.system_id)))
    existing.update(("new_system" if change["kind"] == "system" else "new_segment", change["id"])
                    for change in staged if change["kind"] in {"system", "segment"})
    new_vm_ids = {str(item["id"]) for item in row.proposed_vms}
    # A proposed object must not collapse into an unchanged endpoint that the
    # published plan explicitly treats as a different, existing object.
    references = [item.get("parent_id") for item in row.proposed_vms]
    references += [item[key] for item in row.proposed_flows for key in ("source_id", "target_id")]
    # Before/after endpoints of a staged existing flow are independently
    # registered identities, unless an after endpoint is a declared proposal.
    references += [snapshot.get(key) for change in staged if change["kind"] == "flow"
                   for snapshot in (change.get("before") or {}, change.get("after") or {})
                   for key in ("source_id", "target_id")]
    references += [change["after"]["item_id"] for change in staged if change["kind"] == "new_nic"]
    references += [change["before"]["item_id"] for change in staged if change["kind"] == "nic"]
    existing.update(("new_nic", change["id"]) for change in staged if change["kind"] == "nic")
    proposed_segments = {change["id"] for change in staged if change["kind"] == "new_segment"}
    existing.update(("new_segment", value) for change in staged if change["kind"] == "new_nic"
                    for key, value in change["after"].items() if key in {"zone_id", "vlan_id", "vrf_id"}
                    and value and value not in proposed_segments)
    existing.update(("new_segment", value) for change in staged if change["kind"] == "nic"
                    for fields in (change["before"], change["after"] or {})
                    for key, value in fields.items() if key in {"zone_id", "vlan_id", "vrf_id"}
                    and value and value not in proposed_segments)
    for change in staged:
        if change["kind"] == "flow_path":
            for fact in (change["before"], change["after"]):
                references.extend(fact[key] for key in ("source_id", "target_id"))
                existing.update(("new_segment", str(hop.id)) for hop in decode_path(fact["hops"])
                                if hop.kind == "segment" and str(hop.id) not in proposed_segments)
            existing.add(("flow", change["id"]))
    existing_endpoints = {str(item) for item in references if item and str(item) not in new_vm_ids}
    existing.update(("vm", item) for item in existing_endpoints)
    # A new IS must not collapse into a registered IS explicitly used by
    # another existing endpoint in this very proposal.
    from .main import InfrastructureItem
    existing.update(("new_system", str(item.system_id))
                    for item in db.scalars(select(InfrastructureItem).where(
                        InfrastructureItem.id.in_([UUID(ident) for ident in existing_endpoints])
                    )).all())
    by_proposal = set()
    by_actual = set()
    result = []
    for mapping in mappings:
        key = mapping.kind, str(mapping.proposal_id)
        actual = mapping.kind, str(mapping.actual_id)
        if key not in expected:
            raise HTTPException(422, "Неизвестный проектируемый объект")
        if key in by_proposal or actual in by_actual or actual in existing:
            raise HTTPException(422, "Сопоставление должно быть однозначным; действующее изменение нельзя учитывать повторно")
        by_proposal.add(key)
        by_actual.add(actual)
        result.append({"kind": key[0], "proposal_id": key[1], "actual_id": actual[1]})
    return sorted(result, key=lambda item: (item["kind"], item["proposal_id"]))


def reconcile_new_proposals(row: Any, db: Session, can_read: Callable[[str], bool],
                            mappings: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Compare only explicitly selected canonical entities and mapped endpoints.

    A match proves current register correspondence, not the creation date
    or that deployment was carried out by Architecture Hub.
    """
    from .main import DataFlow, InfrastructureItem

    selected = {(item["kind"], item["proposal_id"]): item["actual_id"] for item in mappings}
    new_vm_ids = {str(item["id"]) for item in row.proposed_vms}
    proposed_system_ids = {change["id"] for change in read_staged(row, db) if change["kind"] == "new_system"}
    system_by_proposal: dict[str, str] = {}
    vm_by_proposal = {}
    checks = []

    def result(kind, proposal, mapped, outcome, fields):
        return {"kind": kind, "id": str(proposal["id"]), "name": proposal["name"],
                "action": "create", "result": outcome, "actual_id": mapped, "fields": fields}

    def add_fields(planned, actual):
        return [{"key": key, "before": None, "planned": str(value),
                 "actual": str(actual.get(key, "")) if actual is not None else None}
                for key, value in planned.items()]

    def field_match(fields):
        return all(field["actual"] == field["planned"] for field in fields)

    # New systems and segments have their own proposed IDs. A mapped live
    # ID must have the correct canonical type; comparison is by explicit ID.
    for change in read_staged(row, db):
        kind = change["kind"]
        if kind not in {"new_system", "new_segment"}:
            continue
        canonical_kind = "system" if kind == "new_system" else "segment"
        if not can_read("systems" if kind == "new_system" else "networks"):
            continue
        mapped = selected.get((kind, change["id"]))
        current = snapshot(canonical_kind, UUID(mapped), db) if mapped else None
        if kind == "new_system" and current is not None and mapped:
            system_by_proposal[change["id"]] = mapped
        planned = change["after"]
        fields = add_fields(planned, current)
        outcome = ("unmapped" if not mapped else "missing" if current is None
                   else "matches" if field_match(fields) else "differs")
        checks.append(result(kind, {**planned, "id": change["id"]}, mapped, outcome, fields))

    def owner_id(proposal):
        owner = str(proposal["system_id"])
        if owner == str(row.system_id):
            return owner
        if owner in proposed_system_ids:
            return system_by_proposal.get(owner)
        return None

    def visible_component(proposal):
        return str(proposal["system_id"]) == str(row.system_id) or can_read("systems")

    # Resolve all component identities first, regardless of proposal order.
    if can_read("infrastructure"):
        for proposal in row.proposed_vms:
            mapped = selected.get(("vm", str(proposal["id"])))
            actual = db.get(InfrastructureItem, UUID(mapped)) if mapped else None
            if visible_component(proposal) and actual and str(actual.system_id) == owner_id(proposal):
                vm_by_proposal[str(proposal["id"])] = actual

    def endpoint(proposal_id):
        # A proposed endpoint cannot be silently interpreted as an old live ID.
        if proposal_id in new_vm_ids:
            actual = vm_by_proposal.get(proposal_id)
            return str(actual.id) if actual else None
        return proposal_id if db.get(InfrastructureItem, UUID(proposal_id)) else None

    if can_read("infrastructure"):
        for proposal in row.proposed_vms:
            if not visible_component(proposal):
                continue
            owner = owner_id(proposal)
            mapped = selected.get(("vm", str(proposal["id"])))
            actual = vm_by_proposal.get(str(proposal["id"]))
            parent = str(proposal.get("parent_id") or "")
            mapped_parent = endpoint(parent) if parent else ""
            if mapped_parent:
                live_parent = db.get(InfrastructureItem, UUID(mapped_parent))
                if not live_parent or str(live_parent.system_id) != owner or live_parent.kind not in {"vm", "server", "host"}:
                    mapped_parent = None
            planned = {"system_id": owner or str(proposal["system_id"]), "name": proposal["name"],
                       "kind": proposal["kind"], "parent_id": mapped_parent if mapped_parent is not None else parent}
            for key in ("description", "environment"):
                if key in proposal:
                    planned[key] = proposal[key]
            current = None if actual is None else {
                "system_id": str(actual.system_id), "name": actual.name, "kind": actual.kind,
                "parent_id": str(actual.parent_id or ""), "description": actual.description or "",
                "environment": str((actual.details or {}).get("environment") or ""),
            }
            fields = add_fields(planned, current)
            status = ("unmapped" if not mapped else "unresolved_endpoint" if owner is None
                      else "missing" if actual is None
                      else "unresolved_endpoint" if mapped_parent is None
                      else "matches" if field_match(fields) else "differs")
            checks.append(result("vm", proposal, mapped, status, fields))

    if can_read("flows") and can_read("infrastructure"):
        hidden_ids = {str(item["id"]) for item in row.proposed_vms if not visible_component(item)}
        scoped_system_ids = {str(row.system_id), *system_by_proposal.values()}
        for proposal in row.proposed_flows:
            if {str(proposal["source_id"]), str(proposal["target_id"])} & hidden_ids:
                continue
            mapped = selected.get(("flow", str(proposal["id"])))
            actual = db.get(DataFlow, UUID(mapped)) if mapped else None
            # Do not expose details of unrelated flows, even if an arbitrary
            # UUID is entered. Both endpoints must exist, one in this IS.
            if actual:
                source = db.get(InfrastructureItem, actual.source_id)
                target = db.get(InfrastructureItem, actual.target_id)
                if not source or not target or not ({str(source.system_id), str(target.system_id)} & scoped_system_ids):
                    actual = None
            source_id, target_id = endpoint(str(proposal["source_id"])), endpoint(str(proposal["target_id"]))
            planned = {"source_id": source_id or str(proposal["source_id"]),
                       "target_id": target_id or str(proposal["target_id"]),
                       "name": proposal["name"], "protocol": proposal.get("protocol", ""),
                       "port": proposal.get("port", "")}
            for key in ("data_description", "security", "schedule", "verification"):
                if key in proposal:
                    planned[key] = proposal[key]
            current = None if actual is None else {key: str(getattr(actual, key) or "") for key in planned}
            fields = add_fields(planned, current)
            status = ("unmapped" if not mapped else "missing" if actual is None
                      else "unresolved_endpoint" if not source_id or not target_id
                      else "matches" if field_match(fields) else "differs")
            checks.append(result("flow", proposal, mapped, status, fields))
    if all(can_read(layer) for layer in ("networks", "infrastructure", "systems")):
        from .main import NetworkInterface, NetworkSegment
        staged = read_staged(row, db)
        declared_segments = {change["id"] for change in staged if change["kind"] == "new_segment"}
        matched = {(check["kind"], check["id"]): check["actual_id"] for check in checks if check["result"] == "matches"}
        for change in staged:
            if change["kind"] != "new_nic":
                continue
            proposal = change["after"]
            mapped = selected.get(("new_nic", change["id"]))
            item = proposal["item_id"]
            owner = matched.get(("vm", item)) if item in new_vm_ids else item
            if owner and item in new_vm_ids:
                component = next(vm for vm in row.proposed_vms if str(vm["id"]) == item)
                system = str(component["system_id"])
                if system in proposed_system_ids and not matched.get(("new_system", system)):
                    owner = None
            if owner and item not in new_vm_ids:
                existing_item = db.get(InfrastructureItem, UUID(owner))
                if not existing_item or existing_item.system_id != row.system_id:
                    owner = None
            planned = {**proposal, "item_id": owner or item}
            unresolved = owner is None
            for key in ("zone_id", "vlan_id", "vrf_id"):
                value = proposal[key]
                if not value:
                    continue
                actual_segment = matched.get(("new_segment", value)) if value in declared_segments else value
                segment = db.get(NetworkSegment, UUID(actual_segment)) if actual_segment else None
                if not segment or segment.kind != key.removesuffix("_id"):
                    unresolved = True
                else:
                    planned[key] = actual_segment
            current = db.get(NetworkInterface, UUID(mapped)) if mapped else None
            # Never reveal the properties of a NIC of a different owner.
            if current and (not owner or str(current.item_id) != owner):
                current = None
            actual = None if current is None else {key: str(getattr(current, key) or "") for key in planned}
            fields = add_fields(planned, actual)
            status = ("unmapped" if not mapped else "unresolved_endpoint" if unresolved
                      else "missing" if actual is None else "matches" if field_match(fields) else "differs")
            checks.append(result("new_nic", {**proposal, "id": change["id"]}, mapped, status, fields))
    return checks
