"""ADR text and canonical references are revision-bound, auditable and isolated."""
from uuid import uuid4

from fastapi.testclient import TestClient

from app.access import ROLE_ACCESS
from app.main import app
from test_decision_reconciliation import VIEWER, audit_count
from test_existing_decision_changes import ADMIN, infrastructure, put
from test_new_decision_business_links import identities, advance


def test_adr_revision_history_scope_and_published_immutability(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        users = identities(client, monkeypatch)
        actor = users["architect"]
        system, _, _, _, flow, decision = infrastructure(client)
        uri = "/api/technical-decisions/" + decision["id"]
        adr = uri + "/adr"
        new_id = str(uuid4())
        planned = put(client, decision, [{"id": flow["id"], "kind": "flow", "action": "remove"}],
                      proposed_vms=[{"id": new_id, "system_id": system["id"], "name": "QA proposed",
                                     "x": 0, "y": 0}], required_services=["business_owner"])
        assert planned.status_code == 200, planned.text
        current = planned.json()
        before = {path: client.get(path).json() for path in ("/api/objects", "/api/infra", "/api/flows")}
        data = {"expected_revision": current["revision"], "decision": "Use isolated component",
                "rationale": "Avoid production dependencies", "alternatives": "Keep existing",
                "consequences": "Requires testing", "evidence": "QA-ADR-001"}
        initial = client.get(adr, headers=actor)
        assert initial.status_code == 200 and initial.json()["current"] is None
        assert initial.headers["cache-control"] == "private, no-store"
        assert client.get(adr, headers={"Authorization": ""}).status_code == 401
        assert client.put(adr, headers=ADMIN, json=data).status_code == 403
        assert client.put(adr, headers=VIEWER, json=data).status_code == 403
        assert client.put(adr, headers=users["business_owner"], json=data).status_code == 403
        assert client.put(adr, headers=actor, json={**data, "rationale": " "}).status_code == 422
        assert client.put(adr, headers=actor, json={**data, "affected": []}).status_code == 422
        saved = client.put(adr, headers=actor, json=data)
        assert saved.status_code == 200, saved.text
        first = saved.json()
        assert first["decision"]["revision"] == current["revision"] + 1
        assert first["adr"]["current"]["content"]["rationale"] == data["rationale"]
        assert first["adr"]["current"]["actor"] == "QA"
        assert first["adr"]["current"]["created_at"].endswith("+00:00")
        assert {"kind": "vm", "id": new_id, "scope": "proposed"} in first["adr"]["affected"]
        assert {"kind": "flow", "id": flow["id"], "scope": "registered"} in first["adr"]["affected"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "flows")
            restricted = client.get(adr, headers=actor).json()
            assert all(ref["kind"] != "flow" for ref in restricted["affected"])
            assert all(ref["kind"] != "flow" for ref in restricted["history"][0]["affected"])
        with monkeypatch.context() as scoped:
            scoped.setitem(app.state._state, "arch_hub_open_access", True)
            assert client.get(adr, headers={"Authorization": ""}).status_code == 403
        limited = client.get(adr, headers=VIEWER).json()
        assert all(ref["kind"] not in ("flow", "vm") for ref in limited["affected"])
        assert client.put(adr, headers=actor, json=data).status_code == 409
        count = audit_count()
        current = first["decision"]
        same = client.put(adr, headers=actor, json={**data, "expected_revision": current["revision"]})
        assert same.status_code == 200 and same.json() == first
        assert audit_count() == count
        new_plan = put(client, current, [{"id": flow["id"], "kind": "flow", "action": "remove"}],
                       required_services=["business_owner"], proposed_vms=[])
        assert new_plan.status_code == 200, new_plan.text
        current = new_plan.json()
        retained = client.get(adr, headers=actor).json()
        assert all(ref["id"] != new_id for ref in retained["affected"])
        assert any(ref["id"] == new_id for ref in retained["history"][0]["affected"])
        reaffirm = client.put(adr, headers=actor, json={**data, "expected_revision": current["revision"]})
        assert reaffirm.status_code == 200, reaffirm.text
        current = reaffirm.json()["decision"]
        assert reaffirm.json()["adr"]["current"]["revision"] == current["revision"]
        assert all(ref["id"] != new_id for ref in reaffirm.json()["adr"]["current"]["affected"])
        changed = client.put(adr, headers=actor, json={**data, "expected_revision": current["revision"],
                                                       "rationale": "New proof received"})
        assert changed.status_code == 200, changed.text
        current = changed.json()["decision"]
        history = client.get(adr, headers=actor).json()["history"]
        assert [x["content"]["rationale"] for x in history] == ["New proof received", data["rationale"], data["rationale"]]
        assert [x["revision"] for x in history] == [current["revision"], current["revision"] - 1, current["revision"] - 3]
        audit = client.get("/api/board/audit", params={"system_id": system["id"]}).json()
        matching = [x for x in audit if x["id"] == history[0]["audit_id"]]
        assert matching and "_adr_record" not in str(matching)
        assert "New proof received" not in str(matching)
        sent = advance(client, "submit", current)
        assert sent.status_code == 200, sent.text
        assert client.put(adr, headers=actor, json={**data, "expected_revision": sent.json()["revision"]}).status_code == 409
        approved = advance(client, "review", sent.json(), users["business_owner"], verdict="approved")
        assert approved.status_code == 200, approved.text
        published = advance(client, "publish", approved.json(), actor)
        assert published.status_code == 200, published.text
        final = client.get(adr, headers=actor).json()
        assert final["published_at"].endswith("+00:00") and final["status"] == "published"
        assert final["history"] == history
        assert client.put(adr, headers=actor, json={**data, "expected_revision": published.json()["revision"]}).status_code == 409
        assert {path: client.get(path).json() for path in before} == before
