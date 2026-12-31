"""A component's proposed IS is not an alias for a registered system."""
from uuid import uuid4, UUID

from fastapi.testclient import TestClient
from app.access import ROLE_ACCESS
from app.main import app, SessionLocal, InfrastructureItem
from test_existing_decision_changes import ADMIN, created, infrastructure, put
from test_new_decision_business_links import advance, identities
from test_decision_implementation_confirmation import publish, health
from test_decision_proposed_architecture import planned, registries


def vm(owner, name, kind="vm", parent=None):
    return {"id": str(uuid4()), "system_id": owner, "name": name, "kind": kind,
            "parent_id": parent, "x": 1, "y": 2}


def flow(start, end):
    return {"id": str(uuid4()), "name": "Proposed application link", "source_id": start,
            "target_id": end, "protocol": "HTTPS", "port": "443"}


def test_projected_system_owns_hosts_components_and_flows_without_registry_changes(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, remote, live, outside, existing_flow, decision = infrastructure(client)
        uri = "/api/technical-decisions/"+decision["id"]
        future = planned("new_system", name="Future IS")
        other = planned("new_system", name="Other future IS")
        host = vm(future["id"], "Future VM")
        component = vm(future["id"], "Future App", "application", host["id"])
        target = vm(other["id"], "Future Queue", "queue")
        exchange = flow(component["id"], target["id"])
        original = registries(client)
        for proposals, components in [
            ([future], [host, component, target]),
            ([future, other], [{**host, "system_id": remote["id"]}]),
            ([future, other], [host, {**component, "system_id": other["id"]}]),
            ([future, other], [host, {**component, "parent_id": live["id"]}]),
            ([future, other], [{**host, "system_id": str(uuid4())}]),
            ([future, other], [host, {**component, "parent_id": target["id"]}, target]),
        ]:
            result = put(client, decision, proposals, proposed_vms=components)
            assert result.status_code == 422, result.text
        assert client.get(uri).json()["revision"] == decision["revision"]
        rewire = {"id": existing_flow["id"], "kind": "flow", "action": "update", "fields": {"target_id": component["id"]}}
        saved = put(client, decision, [future, other, rewire], proposed_vms=[host, component, target], proposed_flows=[exchange])
        assert saved.status_code == 200, saved.text
        row = saved.json()
        assert [x["system_id"] for x in row["proposed_vms"]] == [future["id"], future["id"], other["id"]]
        assert row["proposed_vms"][1]["parent_id"] == host["id"]
        assert row["proposed_flows"][0]["id"] == exchange["id"]
        assert registries(client) == original
        # Removing the proposed owner cannot strand components even in an atomic update.
        rejected = put(client, row, [other], proposed_vms=[host, component, target], proposed_flows=[exchange])
        assert rejected.status_code == 422, rejected.text
        assert client.get(uri).json()["revision"] == row["revision"]
        legacy = client.put(uri, json={"title": row["title"], "expected_revision": row["revision"],
                            "proposed_vms": row["proposed_vms"], "proposed_flows": row["proposed_flows"]})
        assert legacy.status_code == 200, legacy.text
        assert legacy.json()["proposed_vms"] == row["proposed_vms"]
        # A scoped reader may not see or overwrite hidden new-system placement.
        users = identities(client, monkeypatch)
        actor = users["architect"]
        updated = legacy.json()
        comment = client.post(uri+"/comments", json={"body":"Future placement", "anchor_kind":"vm","anchor_id":component["id"]})
        assert comment.status_code == 201
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "systems")
            visible = client.get(uri, headers=actor).json()
            assert visible["proposed_vms"] == [] and visible["proposed_flows"] == []
            assert visible["comments"] == []
            assert visible["existing_changes"] == []
            assert client.put(uri, headers=actor, json={
                "title": updated["title"], "expected_revision": updated["revision"],
                "proposed_vms": [], "proposed_flows": []
            }).status_code == 403
            assert client.post(uri+"/comments", headers=actor, json={"body":"No access", "anchor_kind":"vm",
                               "anchor_id":component["id"]}).status_code == 403
            adr = client.get(uri+"/adr", headers=actor).json()
            assert component["id"] not in [ref["id"] for ref in adr["affected"]]
            assert exchange["id"] not in [ref["id"] for ref in adr["affected"]]
        assert registries(client) == original


def test_reconciliation_of_proposed_owner_parent_and_flow_requires_all_canonical_ids(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, remote, live, outside, _, decision = infrastructure(client)
        uri = "/api/technical-decisions/"+decision["id"]
        suffix = uuid4().hex
        future = planned("new_system", name="New future "+suffix, description="")
        another = planned("new_system", name="Second future "+suffix, description="")
        host = vm(future["id"], "Future VM "+suffix)
        app_vm = vm(future["id"], "Future application "+suffix, "application", host["id"])
        target = vm(another["id"], "Future target "+suffix, "service")
        exchange = flow(app_vm["id"], target["id"])
        external_exchange = flow(app_vm["id"], outside["id"])
        users = identities(client, monkeypatch)
        actor = users["architect"]
        before = registries(client)
        staged = put(client, decision, [future, another], proposed_vms=[host, app_vm, target],
                     proposed_flows=[exchange, external_exchange], required_services=["business_owner"])
        assert staged.status_code == 200, staged.text
        submitted = advance(client, "submit", staged.json())
        assert submitted.status_code == 200, submitted.text
        reviewing = submitted.json()
        # The existing endpoint belongs to the remote IS, not the anchor.
        # Its factual drift must invalidate the review of the proposed system.
        with SessionLocal() as db:
            changed = db.get(InfrastructureItem, UUID(outside["id"]))
            changed.name = "QA changed endpoint"
            db.commit()
        assert client.get(uri).json()["base_changed"]
        assert advance(client, "review", reviewing, users["business_owner"], verdict="approved").status_code == 409
        with SessionLocal() as db:
            changed = db.get(InfrastructureItem, UUID(outside["id"]))
            changed.name = outside["name"]
            db.commit()
        assert not client.get(uri).json()["base_changed"]
        reviewed = advance(client, "review", reviewing, users["business_owner"], verdict="approved")
        assert reviewed.status_code == 200, reviewed.text
        publication = advance(client, "publish", reviewed.json(), actor)
        assert publication.status_code == 200, publication.text
        published = publication.json()
        assert registries(client) == before
        # External inventory is entered by a separate actor, not by the decision.
        canonical_a = created(client, "/api/objects", {"kind": "system", **future["fields"]})
        canonical_b = created(client, "/api/objects", {"kind": "system", **another["fields"]})
        canonical_host = created(client, "/api/infra", {"kind":"vm","name":host["name"],"system_id":canonical_a["id"]})
        canonical_app = created(client, "/api/infra", {"kind":"application","name":app_vm["name"],
            "system_id":canonical_a["id"],"parent_id":canonical_host["id"]})
        canonical_target = created(client, "/api/infra", {"kind":"service","name":target["name"],"system_id":canonical_b["id"]})
        canonical_flow = created(client, "/api/flows", {"name":exchange["name"],"source_id":canonical_app["id"],
            "target_id":canonical_target["id"],"protocol":"HTTPS","port":"443"})
        actual_external_exchange = created(client, "/api/flows", {"name":external_exchange["name"],
            "source_id":canonical_app["id"],"target_id":outside["id"],"protocol":"HTTPS","port":"443"})
        original_after = registries(client)
        def pair(kind, proposal, actual):
            return {"kind":kind,"proposal_id":proposal["id"],"actual_id":actual["id"]}
        all_mappings = [pair("new_system", future, canonical_a), pair("new_system", another, canonical_b),
                        pair("vm",host,canonical_host),pair("vm",app_vm,canonical_app),pair("vm",target,canonical_target),
                        pair("flow",exchange,canonical_flow),pair("flow",external_exchange,actual_external_exchange)]
        def preview(mappings):
            response = advance(client,"reconciliation",published,actor,mappings=mappings)
            assert response.status_code == 200, response.text
            return response.json()
        def by_id(report, proposal):
            return next(x for x in report["new_checks"] if x["id"] == proposal["id"])
        assert not health(client,uri,actor)["implementation"]["can_confirm"]
        partial = preview(all_mappings[2:])  # component and flow IDs alone are insufficient
        assert by_id(partial, host)["result"] == "unresolved_endpoint"
        assert not partial["implementation"]["can_confirm"]
        assert advance(client,"reconciliation",published,actor,mappings=[pair("new_system",future,remote)]).status_code==422
        report = preview(all_mappings)
        assert len(report["new_checks"]) == 7
        assert set(x["result"] for x in report["new_checks"]) == {"matches"}
        assert by_id(report, app_vm)["fields"][0]["planned"] == canonical_a["id"]
        assert report["implementation"]["can_confirm"]
        # Wrong owner cannot be treated as an actual component or expose its fields.
        wrong = preview([*all_mappings[:3], pair("vm",app_vm,live), *all_mappings[4:]])
        assert by_id(wrong,app_vm)["result"] == "missing"
        assert not wrong["implementation"]["can_confirm"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "systems")
            assert not preview(all_mappings)["implementation"]["can_confirm"]
            assert advance(client,"implementation-confirmation",published,actor,mappings=all_mappings).status_code==409
        receipt = advance(client,"implementation-confirmation",published,actor,mappings=all_mappings)
        assert receipt.status_code == 200, receipt.text
        assert health(client,uri,actor)["implementation"]["matches_now"]
        assert registries(client) == original_after
