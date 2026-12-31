"""Revision-bound rationale ledger for technical decisions (no live CMDB edits).
The existing immutable board journal holds the private, structured snapshots.
"""
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .main import (
    AuthUser, BoardAudit, TechnicalDecision, _can_read_decision_layer,
    _decision_editor, _decision_item, _decision_named_reviewer, _decision_response,
    _lock_decision_version, board_actor, db_session, read_staged,
)

router = APIRouter()
FIELDS = ("decision", "rationale", "alternatives", "consequences", "evidence")
LAYERS = {"system": "systems", "vm": "infrastructure", "flow": "flows", "flow_path": "flows",
          "segment": "networks", "nic": "networks", "business_link": "business", "business_process": "business"}


class AdrInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)
    decision: str = Field(min_length=1, max_length=4000)
    rationale: str = Field(min_length=1, max_length=4000)
    alternatives: str = Field(default="", max_length=4000)
    consequences: str = Field(default="", max_length=4000)
    evidence: str = Field(default="", max_length=4000)

    @field_validator(*FIELDS)
    @classmethod
    def clean_text(cls, value: str, info):
        value = value.strip()
        if info.field_name in {"decision", "rationale"} and not value:
            raise ValueError("Decision and rationale cannot be blank")
        if any(ord(ch) < 32 and ch not in "\r\n\t" for ch in value):
            raise ValueError("Invalid control character")
        return value


def reason(row: TechnicalDecision) -> str:
    return f"ADR технического решения {row.id}"


def refs(row: TechnicalDecision, db: Session) -> list[dict]:
    # Only IDs explicitly in the scoping record; proposed IDs are not canonical CIs.
    targets = {("system", str(row.system_id), "registered")}
    proposed = {str(item["id"]) for item in row.proposed_vms}
    for item in row.proposed_vms:
        targets.add(("vm", str(item["id"]), "proposed"))
        if item.get("parent_id"):
            parent = str(item["parent_id"])
            targets.add(("vm", parent, "proposed" if parent in proposed else "registered"))
    for flow in row.proposed_flows:
        targets.add(("flow", str(flow["id"]), "proposed"))
        for key in ("source_id", "target_id"):
            ident = str(flow[key])
            targets.add(("vm", ident, "proposed" if ident in proposed else "registered"))
    for change in read_staged(row, db):
        kind = change["kind"]
        if kind in {"new_system", "new_segment", "new_nic"}:
            targets.add((kind.removeprefix("new_"), str(change["id"]), "proposed"))
        else:
            targets.add(("business_process" if kind == "new_business_link" else kind,
                         str(change["id"]), "registered"))
    owned = {str(item["id"]) for item in row.proposed_vms if str(item["system_id"]) != str(row.system_id)}
    related_flows = {str(flow["id"]) for flow in row.proposed_flows
                     if {str(flow["source_id"]), str(flow["target_id"])} & owned}
    return [{"kind": kind, "id": ident, "scope": scope,
             **({"requires_system_access": True} if scope == "proposed" and
                ((kind == "vm" and ident in owned) or (kind == "flow" and ident in related_flows)) else {})}
            for kind, ident, scope in sorted(targets)]


def visible_refs(values, request: Request):
    return [{key: value for key, value in ref.items() if key != "requires_system_access"}
            for ref in values if isinstance(ref, dict) and ref.get("kind") in LAYERS
            and _can_read_decision_layer(request, LAYERS[ref["kind"]])
            and (not ref.get("requires_system_access") or _can_read_decision_layer(request, "systems"))
            and (ref["kind"] != "nic" or all(_can_read_decision_layer(request, layer) for layer in ("systems", "infrastructure")))
            and (ref["kind"] != "flow_path" or all(_can_read_decision_layer(request, layer) for layer in ("systems", "infrastructure", "networks")))]


def record(event: BoardAudit, row: TechnicalDecision, db: Session, request: Request):
    if not isinstance(event.changes, list) or len(event.changes) != 1:
        return None
    item = event.changes[0]
    if not isinstance(item, dict) or item.get("action") != "record_technical_decision_adr" or item.get("id") != str(row.id):
        return None
    data = item.get("_adr_record")
    if not isinstance(data, dict):
        return None
    try:
        # Validate persisted data before exposing it; no implicit defaults.
        content = {field: str(data["content"][field]) for field in FIELDS}
        revision = int(data["revision"])
        if not 1 <= revision <= row.revision:
            return None
        timestamp = event.timestamp
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        actor = event.actor
        user = db.get(AuthUser, UUID(actor.removeprefix("user:"))) if actor.startswith("user:") else None
        return {"audit_id": str(event.id), "revision": revision, "content": content,
                "actor": user.display_name or user.username if user else actor,
                "created_at": timestamp.isoformat(),
                "affected": visible_refs(data.get("affected", []), request)}
    except (KeyError, ValueError, TypeError):
        return None


def read_ledger(row: TechnicalDecision, db: Session, request: Request):
    # The ledger is append-only. Scope first by an exact decision-specific
    # journal reason, then verify the action and object ID in every record.
    events = db.scalars(select(BoardAudit).where(BoardAudit.reason == reason(row))
                        .order_by(BoardAudit.timestamp.desc(), BoardAudit.id.desc())).all()
    history = [entry for event in events if (entry := record(event, row, db, request))]
    history.sort(key=lambda entry: entry["revision"], reverse=True)
    published = row.published_at
    if published is not None and published.tzinfo is None:
        published = published.replace(tzinfo=timezone.utc)
    return {"decision_id": str(row.id), "revision": row.revision, "status": row.status,
            "published_at": published.isoformat() if published else None,
            "current": history[0] if history else None,
            "history": history, "affected": visible_refs(refs(row, db), request)}


def response(data):
    return JSONResponse(data, headers={"Cache-Control": "private, no-store"})


@router.get("/api/technical-decisions/{decision_id}/adr")
def get_adr(decision_id: UUID, request: Request, db: Session = Depends(db_session)):
    if getattr(request.state, "auth_kind", None) == "open_access":
        raise HTTPException(403, "Для чтения ADR необходим вход в систему")
    connection = db.connection()
    if connection.dialect.name == "sqlite" and not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql("BEGIN")
    return response(read_ledger(_decision_item(decision_id, db), db, request))


@router.put("/api/technical-decisions/{decision_id}/adr")
def save_adr(decision_id: UUID, payload: AdrInput, request: Request, db: Session = Depends(db_session)):
    row = _decision_item(decision_id, db)
    _decision_named_reviewer(request)
    _decision_editor(row, request)
    if row.status not in ("draft", "changes_requested"):
        raise HTTPException(409, "Обоснование можно изменить только в черновике")
    if row.revision != payload.expected_revision:
        raise HTTPException(409, "Decision changed in another session")
    content = payload.model_dump(exclude={"expected_revision"})
    current = read_ledger(row, db, request)["current"]
    if current and current["revision"] == row.revision and current["content"] == content:
        return response({"decision": _decision_response(row, db, request),
                         "adr": read_ledger(row, db, request)})
    _lock_decision_version(row, payload.expected_revision, db)
    row.revision += 1
    row.status = "draft"
    row.base_hash = ""
    row.updated_at = datetime.now(timezone.utc)
    db.add(BoardAudit(reason=reason(row), actor=board_actor(request),
                      changes=[{"action": "record_technical_decision_adr", "id": str(row.id),
                                "system_id": str(row.system_id),
                                "after": {"revision": row.revision},
                                "_adr_record": {"revision": row.revision,
                                                "content": content, "affected": refs(row, db)}}]))
    db.commit()
    return response({"decision": _decision_response(row, db, request),
                     "adr": read_ledger(row, db, request)})
