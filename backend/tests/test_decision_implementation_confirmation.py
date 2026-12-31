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


def test_new_entities_are_reconciled_only_by_explicit_ids_and_direction(monkeypatch):
    from app.main import DataFlow, InfrastructureItem
    from test_existing_decision_changes import created

    with TestClient(app, headers=ADMIN) as client:
        users = identities(client, monkeypatch)
        actor = users["architect"]
        system, remote, source, external, _, decision = infrastructure(client)
        host_id, app_id, flow_id = [str(uuid4()) for _ in range(3)]
        proposal = put(client, decision, [], required_services=["business_owner"], proposed_vms=[
            {"id":app_id, "system_id":system["id"], "name":"New application", "kind":"application",
             "parent_id":host_id, "environment":"PROD", "x":10, "y":20},
            {"id":host_id, "system_id":system["id"], "name":"New host", "x":30, "y":40},
        ], proposed_flows=[
            {"id":flow_id, "source_id":app_id, "target_id":external["id"],
             "name":"New transfer", "protocol":"HTTPS", "port":"443", "verification":"verified"}
        ])
        assert proposal.status_code == 200, proposal.text
        published = publish(client, proposal.json(), users)
        uri = "/api/technical-decisions/" + published["id"]
        host = created(client, "/api/infra", {"system_id":system["id"],"kind":"vm","name":"New host"})
        same_name = created(client, "/api/infra", {"system_id":system["id"],"kind":"vm","name":"New host"})
        other_host = created(client, "/api/infra", {"system_id":remote["id"],"kind":"vm","name":"New host"})
        component = created(client, "/api/infra", {"system_id":system["id"],"kind":"application",
                    "parent_id":host["id"],"name":"New application","details":{"environment":"PROD"}})
        flow = created(client, "/api/flows", {"source_id":component["id"],"target_id":external["id"],
                    "name":"New transfer","protocol":"HTTPS","port":"443","verification":"verified"})
        reverse = created(client, "/api/flows", {"source_id":external["id"],"target_id":component["id"],
                    "name":"New transfer","protocol":"HTTPS","port":"443","verification":"verified"})
        initial = health(client, uri, actor)
        assert [row["result"] for row in initial["new_checks"]] == ["unmapped"]*3
        assert initial["implementation"]["can_confirm"] is False
        assert health(client, uri, VIEWER)["new_checks"] == []
        mappings = [
            {"kind":"vm","proposal_id":app_id,"actual_id":component["id"]},
            {"kind":"vm","proposal_id":host_id,"actual_id":host["id"]},
            {"kind":"flow","proposal_id":flow_id,"actual_id":flow["id"]},
        ]
        def preview(values, expected=200, headers=actor):
            result = client.post(uri+"/reconciliation",headers=headers,json={
                "expected_revision":published["revision"],"mappings":values})
            assert result.status_code == expected, result.text
            return result.json()
        def confirm(values, expected=200):
            result = client.post(uri+"/implementation-confirmation",headers=actor,json={
                "expected_revision":published["revision"],"mappings":values})
            assert result.status_code == expected, result.text
            return result.json()
        audits = audit_count()
        preview(mappings, 403, ADMIN)
        preview([*mappings, mappings[0]], 422)
        preview([{**mappings[0],"proposal_id":str(uuid4())}], 422)
        preview([mappings[0],{**mappings[1],"actual_id":component["id"]}], 422)
        preview([mappings[0],{**mappings[1],"actual_id":external["id"]}], 422)
        partial = preview([mappings[0],mappings[2]])
        assert partial["new_checks"][0]["result"] == "unresolved_endpoint"
        assert partial["implementation"]["can_confirm"] is False
        wrong = preview([mappings[0],{**mappings[1],"actual_id":other_host["id"]},mappings[2]])
        assert wrong["new_checks"][1]["result"] == "missing"
        assert all(field["actual"] is None for field in wrong["new_checks"][1]["fields"])
        wrong_parent = preview([mappings[0],{**mappings[1],"actual_id":same_name["id"]},mappings[2]])
        assert wrong_parent["new_checks"][0]["result"] == "differs"
        wrong_direction = preview([*mappings[:2],{**mappings[2],"actual_id":reverse["id"]}])
        assert wrong_direction["new_checks"][2]["result"] == "differs"
        assert wrong_direction["implementation"]["can_confirm"] is False
        assert preview(mappings)["implementation"]["can_confirm"] is True
        assert audit_count() == audits
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "flows")
            assert preview(mappings)["implementation"]["can_confirm"] is False
            confirm(mappings,409)
        # Re-read during confirmation: a changed protocol cannot slip through.
        with SessionLocal() as db:
            db.get(DataFlow, UUID(flow["id"])).port = "8443"
            db.commit()
        confirm(mappings,409)
        assert audit_count() == audits
        with SessionLocal() as db:
            db.get(DataFlow, UUID(flow["id"])).port = "443"
            db.commit()
        before = {path: client.get(path).json() for path in ("/api/infra","/api/flows")}
        receipt = confirm(mappings)
        assert confirm(list(reversed(mappings))) == receipt
        confirm([*mappings[:2],{**mappings[2],"actual_id":reverse["id"]}],409)
        confirm([],409)
        current = health(client, uri, actor)
        assert current["implementation"]["matches_now"] is True
        assert [row["actual_id"] for row in current["new_checks"]] == [component["id"],host["id"],flow["id"]]
        assert audit_count() == audits+1
        assert before == {path: client.get(path).json() for path in before}
        with SessionLocal() as db:
            event=db.get(BoardAudit,UUID(receipt["audit_id"]))
            assert event.changes[0]["after"]["checks_count"] == 3
            assert len(event.changes[0]["_implementation_mappings"]) == 3
            db.get(InfrastructureItem, UUID(component["id"])).parent_id = UUID(same_name["id"])
            db.commit()
        assert health(client, uri, actor)["implementation"]["matches_now"] is False
        public=client.get("/api/board/audit",params={"system_id":system["id"]}).json()
        event=next(row for row in public if row["id"]==receipt["audit_id"])
        assert "_implementation_mappings" not in event["changes"][0]
