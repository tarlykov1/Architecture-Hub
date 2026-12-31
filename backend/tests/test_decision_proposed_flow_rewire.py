"""An existing transport retains its ID when its target is a planned component."""
from uuid import uuid4
from fastapi.testclient import TestClient
from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, created, infrastructure, put
from test_new_decision_business_links import advance, identities
from test_decision_proposed_architecture import planned, registries
from test_decision_proposed_system_placement import vm


def test_existing_flow_rewire_uses_explicit_verified_component_mapping(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, remote, live, outside, existing, decision = infrastructure(client)
        uri = "/api/technical-decisions/" + decision["id"]
        suffix = uuid4().hex
        future = planned("new_system", name="QA future " + suffix, description="")
        component = vm(future["id"], "QA target " + suffix, "application")
        change = {"kind": "flow", "action": "update", "id": existing["id"],
                  "fields": {"target_id": component["id"], "port": "8443"}}
        users = identities(client, monkeypatch)
        actor = users["architect"]
        before = registries(client)
        staged = put(client, decision, [future, change], proposed_vms=[component], required_services=["business_owner"])
        assert staged.status_code == 200, staged.text
        submitted = advance(client, "submit", staged.json())
        assert submitted.status_code == 200, submitted.text
        reviewing = advance(client, "review", submitted.json(), users["business_owner"], verdict="approved")
        assert reviewing.status_code == 200, reviewing.text
        publication = advance(client, "publish", reviewing.json(), actor)
        assert publication.status_code == 200, publication.text
        published = publication.json()
        assert registries(client) == before
        canonical_system = created(client, "/api/objects", {"kind":"system", **future["fields"]})
        canonical_target = created(client, "/api/infra", {"kind":"application", "name":component["name"],
                                                              "system_id":canonical_system["id"]})
        other = created(client, "/api/infra", {"kind":"application", "name":"QA unrelated " + suffix,
                                                  "system_id":canonical_system["id"]})
        pairs = [{"kind":"new_system", "proposal_id":future["id"], "actual_id":canonical_system["id"]},
                 {"kind":"vm", "proposal_id":component["id"], "actual_id":canonical_target["id"]}]
        def preview(mappings):
            value = advance(client, "reconciliation", published, actor, mappings=mappings)
            assert value.status_code == 200, value.text
            return value.json()
        def flow_check(report):
            return next(c for c in report["checks"] if c["id"]==existing["id"])
        initial = preview([])
        assert flow_check(initial)["result"] == "unresolved_endpoint"
        assert not initial["implementation"]["can_confirm"]
        # Even with matching mapped identity, the old registered flow still differs.
        assert flow_check(preview(pairs))["result"] == "unchanged"
        assert advance(client,"reconciliation",published,actor,mappings=[pairs[0],{**pairs[1],"actual_id":outside["id"]}]).status_code == 422
        assert advance(client,"reconciliation",published,actor,mappings=[{**pairs[0],"actual_id":remote["id"]},pairs[1]]).status_code == 422
        # A separate inventory operation implements the rewire; the decision
        # has never modified either the old or the new registered object.
        r = client.put("/api/flows/"+existing["id"],json={"name":existing["name"],"source_id":live["id"],
                    "target_id":canonical_target["id"],"protocol":"HTTPS","port":"8443","security":"TLS"})
        assert r.status_code == 200, r.text
        after = registries(client)
        assert flow_check(preview(pairs[1:]))["result"] == "unresolved_endpoint"
        wrong = preview([pairs[0],{**pairs[1],"actual_id":other["id"]}])
        assert flow_check(wrong)["result"] == "unresolved_endpoint"
        assert not wrong["implementation"]["can_confirm"]
        assert advance(client,"implementation-confirmation",published,actor,mappings=[]).status_code==409
        complete = preview(pairs)
        check = flow_check(complete)
        assert check["result"] == "matches"
        target = next(f for f in check["fields"] if f["key"]=="target_id")
        assert target == {"key":"target_id","before":outside["id"],"planned":canonical_target["id"],"actual":canonical_target["id"]}
        assert complete["implementation"]["can_confirm"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "infrastructure")
            assert not preview(pairs)["implementation"]["can_confirm"]
            assert advance(client,"implementation-confirmation",published,actor,mappings=pairs).status_code==409
        confirmed = advance(client,"implementation-confirmation",published,actor,mappings=pairs)
        assert confirmed.status_code == 200, confirmed.text
        receipt=client.get(uri+"/reconciliation",headers=actor).json()
        assert receipt["implementation"]["matches_now"]
        assert flow_check(receipt)["result"] == "matches"
        assert registries(client) == after
        # The plan retains project identities rather than rewriting the original document.
        frozen=client.get(uri,headers=actor).json()
        assert next(c for c in frozen["existing_changes"] if c["id"]==existing["id"])["after"]["target_id"]==component["id"]
