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
        assert put(client, decision, [future, new_path, {"kind":"flow","id":flow["id"],"action":"update","fields":{"target_id":outside["id"]}}]).status_code == 422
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
