"""A named confirmation records a match without applying the plan."""
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app.access import ROLE_ACCESS
from app.main import ArchitectureObject, BoardAudit, SessionLocal, app
from test_decision_reconciliation import VIEWER, audit_count
from test_existing_decision_changes import ADMIN, infrastructure, put
from test_new_decision_business_links import advance, identities


def publish(client, preview, users):
    submitted = advance(client, "submit", preview)
    assert submitted.status_code == 200, submitted.text
    approved = advance(client, "review", submitted.json(), users["business_owner"], verdict="approved")
    assert approved.status_code == 200, approved.text
    published = advance(client, "publish", approved.json(), users["architect"])
    assert published.status_code == 200, published.text
    return published.json()


def set_description(system, description):
    with SessionLocal() as db:
        row = db.get(ArchitectureObject, UUID(system["id"]))
        row.description = description
        db.commit()


def health(client, uri, actor):
    result = client.get(uri + "/reconciliation", headers=actor)
    assert result.status_code == 200, result.text
    return result.json()


def test_explicit_confirmation_rechecks_records_once_and_keeps_registry_unchanged(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        users = identities(client, monkeypatch)
        actor = users["architect"]
        system, _, _, _, flow, decision = infrastructure(client)
        uri = "/api/technical-decisions/" + decision["id"]
        endpoint = "implementation-confirmation"
        planned = "QA-WORK-verified-at-confirmation"
        response = put(client, decision, [
            {"id": system["id"], "kind": "system", "action": "update", "fields": {"description": planned}},
            {"id": flow["id"], "kind": "flow", "action": "remove"},
        ], required_services=["business_owner"])
        assert response.status_code == 200, response.text
        assert advance(client, endpoint, response.json(), actor).status_code == 409
        published = publish(client, response.json(), users)
        assert advance(client, endpoint, published, ADMIN).status_code == 403
        assert advance(client, endpoint, published, VIEWER).status_code == 403
        assert advance(client, endpoint, published, users["business_owner"]).status_code == 403
        assert "implementation" not in health(client, uri, VIEWER)
        assert advance(client, endpoint, {**published, "revision": published["revision"] + 1}, actor).status_code == 409
        assert health(client, uri, actor)["implementation"] == {
            "can_confirm": False, "matches_now": False, "receipt": None,
        }
        set_description(system, planned)
        assert client.delete("/api/flows/" + flow["id"]).status_code in (200, 204)
        assert health(client, uri, actor)["implementation"]["can_confirm"] is True

        # The field regresses after the browser displays a matching result.
        set_description(system, "QA-WORK-drift")
        audits = audit_count()
        assert advance(client, endpoint, published, actor).status_code == 409
        assert audit_count() == audits
        set_description(system, planned)

        # A partial projection must never become permission to confirm the full plan.
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "flows")
            partial = health(client, uri, actor)
            assert len(partial["checks"]) == 1
            assert partial["implementation"]["can_confirm"] is False
            assert advance(client, endpoint, published, actor).status_code == 409
        assert audit_count() == audits

        registries = {path: client.get(path).json() for path in ("/api/objects", "/api/infra", "/api/flows")}
        current_decision = client.get(uri).json()
        response = advance(client, endpoint, published, actor)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "private, no-store"
        receipt = response.json()
        assert receipt["confirmed_by"] == "QA"
        assert receipt["confirmed_at"].endswith("+00:00")
        assert health(client, uri, actor)["implementation"] == {
            "can_confirm": False, "matches_now": True, "receipt": receipt,
        }
        assert advance(client, endpoint, published, actor).json() == receipt
        assert audit_count() == audits + 1
        assert client.get(uri).json() == current_decision
        assert {path: client.get(path).json() for path in registries} == registries

        with SessionLocal() as db:
            audit = db.get(BoardAudit, UUID(receipt["audit_id"]))
            assert audit.actor.startswith("user:")
            assert audit.changes == [{
                "action": "confirm_technical_decision_implementation", "id": published["id"],
                "system_id": system["id"], "before": None, "after": {"revision": published["revision"], "checks_count": 2},
            }]

        visible_history=client.get("/api/board/audit", params={"system_id": system["id"]})
        assert visible_history.status_code == 200, visible_history.text
        assert any(event["id"] == receipt["audit_id"] for event in visible_history.json())

        set_description(system, "QA-WORK-subsequent-change")
        assert health(client, uri, actor)["implementation"] == {
            "can_confirm": False, "matches_now": False, "receipt": receipt,
        }


def test_unmapped_proposed_vm_blocks_full_plan_confirmation(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        users = identities(client, monkeypatch)
        system, _, _, _, _, decision = infrastructure(client)
        proposed_id = str(uuid4())
        proposal = put(client, decision, [{
            "id": system["id"], "kind": "system", "action": "update", "fields": {"description": "Planned"},
        }], proposed_vms=[{
            "id": proposed_id, "system_id": system["id"], "name": "QA-WORK-New",
            "x": 0, "y": 0,
        }], required_services=["business_owner"])
        assert proposal.status_code == 200, proposal.text
        published = publish(client, proposal.json(), users)
        set_description(system, "Planned")
        actor = users["architect"]
        result = health(client, "/api/technical-decisions/" + published["id"], actor)
        assert [check["result"] for check in result["checks"]] == ["matches"]
        assert result["implementation"]["can_confirm"] is False
        audits = audit_count()
        assert advance(client, "implementation-confirmation", published, actor).status_code == 409
        assert audit_count() == audits
        assert not any(vm["id"] == proposed_id for vm in client.get("/api/infra").json())
