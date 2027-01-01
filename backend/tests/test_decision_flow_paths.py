"""Declared ordered path planning, not measured network routing."""
import json
from uuid import uuid4

from fastapi.testclient import TestClient

from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, created, put
from test_decision_segment_lifecycle import setup, segment_action
from test_decision_existing_nics import change
from test_decision_proposed_architecture import planned, registries
from test_new_decision_business_links import advance, identities


def path(flow, hops):
    return {"kind": "flow_path", "id": flow["id"], "action": "update",
            "fields": {"hops": json.dumps(hops)}}


def hop(item, kind="segment", **fields):
    return {"kind": kind, "id": item["id"], **fields}


def local_path(client):
    anchor, live, outside, external, decision, zone, vlan, nic = setup(client)
    peer = created(client, "/api/infra", {"name": "local target", "kind": "vm", "system_id": anchor["id"]})
    flow = created(client, "/api/flows", {"name": "Declared local path", "source_id": live["id"], "target_id": peer["id"]})
    asset = created(client, "/api/network-assets", {"name": "Existing router " + uuid4().hex, "kind": "router"})
    uri = "/api/flows/" + flow["id"] + "/network-path"
    assert client.put(uri, json=[{"segment_id": zone["id"], "position": 0},
                                 {"asset_id": asset["id"], "position": 1, "notes": "Original hop"}]).status_code == 200
    return anchor, live, outside, external, decision, zone, vlan, nic, flow, asset, uri


def test_ordered_path_plan_scope_atomicity_and_retirement(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, live, outside, external, decision, zone, vlan, nic, flow, asset, uri = local_path(client)
        target = "/api/technical-decisions/" + decision["id"]
        baseline = registries(client)
        original = client.get(uri).json()
        candidates = client.get(target).json()["eligible_flow_paths"]
        assert flow["id"] in {c["id"] for c in candidates}
        future = planned("new_segment", name="Future path segment " + uuid4().hex, kind="vlan")
        new_path = path(flow, [hop(asset, "asset", notes="Retained"), hop(future)])
        retiring = segment_action(zone, "remove")
        detach = change(nic, zone_id="")
        unrelated = created(client, "/api/networks", {"name": "Unrelated " + uuid4().hex, "kind": "zone"})
        baseline = registries(client)
        for invalid in [path(flow, [hop(zone), hop(zone)]), path(flow, [hop(unrelated)]),
                        path(flow, [hop(future)]), path(flow, [{**hop(zone), "verification": "proven"}]),
                        path(flow, [{**hop(zone), "notes": "a" * 2001}]),
                        path(flow, [hop(asset, "asset"), hop(zone), hop(vlan)] * 34)]:
            assert put(client, decision, [invalid]).status_code == 422
        assert put(client, decision, [retiring, detach]).status_code == 422
        assert put(client, decision, [retiring, detach, path(flow, [hop(zone), hop(vlan)])]).status_code == 422
        assert put(client, decision, [future, new_path, {"kind":"flow","id":flow["id"],"action":"remove","fields":{}}]).status_code == 422
        assert put(client, decision, [future, new_path, {"kind":"flow","id":flow["id"],"action":"update","fields":{"target_id":live["id"]}}]).status_code == 422
        assert put(client, decision, [future, new_path, {"kind":"flow","id":flow["id"],"action":"update","fields":{"target_id":str(uuid4())}}]).status_code == 422
        saved = put(client, decision, [future, {**new_path, "before": {"hops":"[]"}}, retiring, detach])
        assert saved.status_code == 200, saved.text
        row = saved.json()
        entry = next(c for c in row["existing_changes"] if c["kind"] == "flow_path")
        assert [h["id"] for h in json.loads(entry["before"]["hops"])] == [zone["id"], asset["id"]]
        assert [h["id"] for h in json.loads(entry["after"]["hops"])] == [asset["id"], future["id"]]
        assert next(s for s in row["eligible_segments"] if s["id"] == zone["id"])["can_remove"]
        assert registries(client) == baseline and client.get(uri).json() == original
        user = identities(client, monkeypatch)["architect"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "networks")
            restricted = client.get(target, headers=user).json()
            assert not restricted["can_plan_flow_paths"]
            assert "eligible_flow_paths" not in restricted
            assert not any(c["kind"] == "flow_path" for c in restricted["existing_changes"])
            assert client.put(target, headers=user, json={"title": row["title"], "expected_revision": row["revision"], "existing_changes": []}).status_code == 403
        assert put(client, row, [future, retiring, detach]).status_code == 422
        # A new actual consumer after planning blocks review atomically.
        assert client.put("/api/flows/" + external["id"] + "/network-path", json=[{"position": 0, "segment_id": zone["id"]}]).status_code == 200
        assert advance(client, "submit", row).status_code == 409


def test_path_reconciliation_requires_explicit_project_segment_mapping(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, live, outside, external, decision, zone, vlan, nic, flow, asset, uri = local_path(client)
        future = planned("new_segment", name="End state path " + uuid4().hex, kind="vlan")
        desired = path(flow, [hop(asset, "asset", notes="Retained and ordered"), hop(future)])
        original = client.get(uri).json()
        users = identities(client, monkeypatch)
        actor = users["architect"]
        saved = put(client, decision, [future, desired], required_services=["business_owner"])
        assert saved.status_code == 200, saved.text
        submitted = advance(client, "submit", saved.json()); assert submitted.status_code == 200, submitted.text
        approved = advance(client, "review", submitted.json(), users["business_owner"], verdict="approved"); assert approved.status_code == 200, approved.text
        published = advance(client, "publish", approved.json(), actor); assert published.status_code == 200, published.text
        row = published.json()
        assert client.get(uri).json() == original
        def report(mappings):
            response = advance(client, "reconciliation", row, actor, mappings=mappings)
            assert response.status_code == 200, response.text
            result = response.json()
            return result, next(c for c in result["checks"] if c["kind"] == "flow_path")
        result, check = report([])
        assert check["result"] == "unresolved_endpoint" and not result["implementation"]["can_confirm"]
        actual = created(client, "/api/networks", {"name": future["fields"]["name"], "kind": "vlan"})
        mapping = [{"kind": "new_segment", "proposal_id": future["id"], "actual_id": actual["id"]}]
        assert advance(client, "reconciliation", row, actor, mappings=[{**mapping[0], "actual_id": zone["id"]}]).status_code == 422
        result, check = report(mapping)
        assert check["result"] == "unchanged" and not result["implementation"]["can_confirm"]
        assert client.put(uri, json=[{"asset_id": asset["id"], "position": 0, "notes": "Retained and ordered"},
                                    {"segment_id": actual["id"], "position": 1}]).status_code == 200
        result, check = report(mapping)
        assert check["result"] == "matches" and result["implementation"]["can_confirm"]
        assert [h["id"] for h in json.loads(next(c for c in row["existing_changes"] if c["kind"]=="flow_path")["after"]["hops"])] == [asset["id"], future["id"]]


def test_combined_path_and_rewire_frozen_endpoints_owners_and_explicit_reconciliation(monkeypatch):
    from test_decision_proposed_system_placement import vm
    with TestClient(app, headers=ADMIN) as client:
        anchor, live, outside, external, decision, zone, vlan, nic, flow, asset, uri = local_path(client)
        suffix=uuid4().hex
        old_target=flow["target_id"]
        future_is=planned("new_system",name="Future path IS "+suffix,description="")
        future_vm=vm(future_is["id"],"Future receiver "+suffix,"application")
        future_segment=planned("new_segment",name="Future VLAN "+suffix,kind="vlan")
        rewire={"kind":"flow","id":flow["id"],"action":"update","fields":{"target_id":future_vm["id"]}}
        desired=path(flow,[hop(asset,"asset",notes="Retained asset"),hop(future_segment)])
        old_hops=path(flow,[hop(zone),hop(asset,"asset",notes="Original hop")])
        original=client.get(uri).json()
        original_graph=registries(client)
        same=put(client,decision,[old_hops]);assert same.status_code==422,same.text
        # Explicitly retaining the hop list is meaningful only with changed endpoints.
        first=put(client,decision,[future_is,rewire,old_hops],proposed_vms=[future_vm]);assert first.status_code==200,first.text
        retained=next(c for c in first.json()["existing_changes"] if c["kind"]=="flow_path")
        assert retained["before"]["hops"]==retained["after"]["hops"]
        assert retained["after"]["target_id"]==future_vm["id"]
        assert retained["after"]["target_system_id"]==future_is["id"]
        assert put(client,first.json(),[future_is,old_hops],proposed_vms=[future_vm]).status_code==422
        saved=put(client,first.json(),[future_is,future_segment,rewire,{**desired,"after":{"target_id":outside["id"]}}],proposed_vms=[future_vm],required_services=["business_owner"])
        assert saved.status_code==200,saved.text
        staged=saved.json()
        change=next(c for c in staged["existing_changes"] if c["kind"]=="flow_path")
        assert change["before"]["target_id"]==old_target and change["before"]["target_system_id"]==anchor["id"]
        assert change["after"]["target_id"]==future_vm["id"] and change["after"]["target_system_id"]==future_is["id"]
        assert registries(client)==original_graph and client.get(uri).json()==original
        users=identities(client,monkeypatch);actor=users["architect"]
        submitted=advance(client,"submit",staged);assert submitted.status_code==200,submitted.text
        approved=advance(client,"review",submitted.json(),users["business_owner"],verdict="approved");assert approved.status_code==200,approved.text
        published=advance(client,"publish",approved.json(),actor);assert published.status_code==200,published.text
        row=published.json()
        actual_is=created(client,"/api/objects",{"kind":"system",**future_is["fields"]})
        actual_vm=created(client,"/api/infra",{"kind":"application","name":future_vm["name"],"system_id":actual_is["id"]})
        actual_segment=created(client,"/api/networks",{"name":future_segment["fields"]["name"],"kind":"vlan"})
        mappings=[{"kind":"new_system","proposal_id":future_is["id"],"actual_id":actual_is["id"]},
                  {"kind":"vm","proposal_id":future_vm["id"],"actual_id":actual_vm["id"]},
                  {"kind":"new_segment","proposal_id":future_segment["id"],"actual_id":actual_segment["id"]}]
        def report(pairs=mappings):
            res=advance(client,"reconciliation",row,actor,mappings=pairs);assert res.status_code==200,res.text
            value=res.json();return value,next(c for c in value["checks"] if c["kind"]=="flow_path")
        assert report([])[1]["result"]=="unresolved_endpoint"
        assert report()[1]["result"]=="unchanged"
        def actual_rewire(target_id):
            res=client.put("/api/flows/"+flow["id"],json={"name":flow["name"],"source_id":live["id"],"target_id":target_id})
            assert res.status_code==200,res.text
        # A third-party endpoint makes this particular route unavailable for comparison.
        actual_rewire(outside["id"])
        _,wrong=report();assert wrong["result"]=="missing" and all(f["actual"] is None for f in wrong["fields"])
        actual_rewire(actual_vm["id"])
        result,partial=report();assert partial["result"]=="differs" and not result["implementation"]["can_confirm"]
        assert report(mappings[:2])[1]["result"]=="unresolved_endpoint"
        assert advance(client,"implementation-confirmation",row,actor,mappings=mappings).status_code==409
        assert client.put(uri,json=[{"position":0,"asset_id":asset["id"],"notes":"Retained asset"},{"position":1,"segment_id":actual_segment["id"]}]).status_code==200
        result,complete=report();assert complete["result"]=="matches" and result["implementation"]["can_confirm"]
        fields={f["key"]:f for f in complete["fields"]}
        assert fields["target_id"]["actual"]==fields["target_id"]["planned"]==actual_vm["id"]
        assert fields["target_system_id"]["actual"]==fields["target_system_id"]["planned"]==actual_is["id"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"],"networks")
            restricted=advance(client,"reconciliation",row,actor,mappings=mappings)
            assert restricted.status_code==200,restricted.text
            assert not restricted.json()["implementation"]["can_confirm"]
            assert not any(c["kind"]=="flow_path" for c in restricted.json()["checks"])
        graph=registries(client);canonical_path=client.get(uri).json()
        confirmed=advance(client,"implementation-confirmation",row,actor,mappings=mappings);assert confirmed.status_code==200,confirmed.text
        frozen=client.get("/api/technical-decisions/"+row["id"],headers=actor).json()
        assert next(c for c in frozen["existing_changes"] if c["kind"]=="flow_path")["after"]["target_id"]==future_vm["id"]
        assert next(c for c in frozen["existing_changes"] if c["kind"]=="flow_path")["after"]["target_system_id"]==future_is["id"]
        assert registries(client)==graph and client.get(uri).json()==canonical_path


def test_combined_path_rejects_drift_of_registered_destination_owner():
    with TestClient(app,headers=ADMIN) as client:
        anchor, live, outside, external, decision, zone, vlan, nic, flow, asset, uri=local_path(client)
        target=created(client,"/api/infra",{"kind":"vm","name":"Registry destination","system_id":anchor["id"]})
        rewire={"kind":"flow","id":flow["id"],"action":"update","fields":{"target_id":target["id"]}}
        desired=path(flow,[hop(asset,"asset")])
        saved=put(client,decision,[rewire,desired]);assert saved.status_code==200,saved.text
        row=saved.json()
        moved=client.put("/api/infra/"+target["id"],json={"kind":"vm","name":target["name"],"system_id":outside["system_id"]})
        assert moved.status_code==200,moved.text
        assert put(client,row,[rewire,desired]).status_code==409
        assert advance(client,"submit",row).status_code==409
        frozen=client.get("/api/technical-decisions/"+decision["id"]).json()
        assert frozen["revision"]==row["revision"]
        assert frozen["existing_changes"]==row["existing_changes"]
