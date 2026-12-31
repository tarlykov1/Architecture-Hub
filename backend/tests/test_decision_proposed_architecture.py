"""New IS and network objects are revisioned proposals, never registry writes."""
from uuid import uuid4

from fastapi.testclient import TestClient

from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, created, infrastructure, put
from test_new_decision_business_links import advance, identities
from test_decision_implementation_confirmation import publish, health


def planned(proposal_kind, **fields):
    return {"id": str(uuid4()), "kind": proposal_kind, "action": "create", "fields": fields}


def registries(client):
    return {path: sorted(client.get(path).json(), key=lambda row: row["id"])
            for path in ("/api/objects", "/api/networks", "/api/infra", "/api/flows",
                         "/api/network-interfaces")}


def test_projected_system_and_three_network_types_are_isolated_and_revisioned():
    with TestClient(app, headers=ADMIN) as client:
        anchor, _, _, _, _, decision = infrastructure(client)
        uri = "/api/technical-decisions/" + decision["id"]
        proposals = [planned("new_system", name="  QA new system  ", description="Future IS")]
        proposals += [planned("new_segment", name="QA " + kind, kind=kind, description="Future network")
                      for kind in ("zone", "vrf", "vlan")]
        before = registries(client)
        saved = put(client, decision, [{**x, "before": {"name": "forged"}, "after": {"name": "forged"}}
                                      for x in proposals])
        assert saved.status_code == 200, saved.text
        row = saved.json()
        assert row["system_id"] == anchor["id"]
        assert row["revision"] == decision["revision"] + 1
        assert [x["id"] for x in row["existing_changes"]] == [x["id"] for x in proposals]
        assert row["existing_changes"][0]["after"] == {"name": "QA new system", "description": "Future IS"}
        assert all(x["before"] == {} and x["impacts"] == [] for x in row["existing_changes"])
        assert [x["after"]["kind"] for x in row["existing_changes"][1:]] == ["zone", "vrf", "vlan"]
        assert registries(client) == before
        # Repeated GET and an older-client PUT (omitted plan) preserve IDs.
        assert client.get(uri).json()["existing_changes"] == row["existing_changes"]
        legacy = client.put(uri, json={"title": row["title"], "expected_revision": row["revision"]})
        assert legacy.status_code == 200, legacy.text
        assert legacy.json()["existing_changes"] == row["existing_changes"]
        assert put(client, row, []).status_code == 409
        draft = legacy.json()
        revised = put(client, draft, [{**proposals[0], "fields": {"name": "Revised IS"}},
                                      *proposals[2:]])
        assert revised.status_code == 200, revised.text
        assert revised.json()["existing_changes"][0]["id"] == proposals[0]["id"]
        assert revised.json()["existing_changes"][0]["after"]["description"] == ""
        assert len(revised.json()["existing_changes"]) == 3
        assert registries(client) == before


def test_new_object_validation_scope_and_stale_replacement(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, _, source, _, _, decision = infrastructure(client)
        live_segment = created(client, "/api/networks", {"kind": "zone", "name": "QA " + uuid4().hex})
        before = registries(client)
        uri = "/api/technical-decisions/" + decision["id"]
        system = planned("new_system", name="QA planned")
        segment = planned("new_segment", name="QA planned network", kind="vlan")
        for proposal in (
            planned("new_system", name=" "), planned("new_system", name="a", kind="system"),
            planned("new_segment", name="a", kind="invalid"), planned("new_segment", name="a"),
            planned("new_segment", name="a", kind="vrf", description="x"*2001),
            {**system, "action": "update"}, {**segment, "fields": {"name": "a", "kind": "zone", "ip": "10.0.0.0/8"}},
        ):
            result = put(client, decision, [proposal])
            assert result.status_code == 422, result.text
        assert put(client, decision, [{**system, "id": anchor["id"]}]).status_code == 409
        assert put(client, decision, [{**segment, "id": live_segment["id"]}]).status_code == 409
        assert put(client, decision, [system, {**segment, "id": system["id"]}]).status_code == 422
        assert put(client, decision, [system, system]).status_code == 422
        assert put(client, decision, [system], proposed_vms=[
            {"id": system["id"], "name": "Colliding VM", "system_id": anchor["id"], "x": 1, "y": 2}
        ]).status_code == 422
        assert client.get(uri).json()["revision"] == decision["revision"]
        saved = put(client, decision, [system, segment])
        assert saved.status_code == 200, saved.text
        row = saved.json()
        users = identities(client, monkeypatch)
        actor = users["architect"]
        # Deny layer; its snapshot and anchor do not leak, and whole replacement fails.
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "networks")
            visible = client.get(uri, headers=actor).json()
            assert visible["existing_changes_count"] == 1
            assert visible["existing_changes"][0]["id"] == system["id"]
            assert client.post(uri+"/comments", headers=actor, json={
                "body": "restricted", "anchor_kind": "new_segment", "anchor_id": segment["id"]
            }).status_code == 403
            assert client.put(uri, headers=actor, json={
                "title": row["title"], "expected_revision": row["revision"], "existing_changes": []
            }).status_code == 403
        assert client.get(uri).json()["existing_changes"] == row["existing_changes"]
        # Legacy client also cannot introduce a component with an already used project ID.
        assert client.put(uri, json={
            "title": row["title"], "expected_revision": row["revision"],
            "proposed_vms": [{"id": segment["id"], "name": "Collision", "system_id": anchor["id"], "x": 1, "y": 2}],
        }).status_code == 422
        assert registries(client) == before


def test_published_new_object_mapping_requires_exact_ids_types_and_full_scope(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, _, _, _, _, decision = infrastructure(client)
        uri = "/api/technical-decisions/" + decision["id"]
        suffix = uuid4().hex
        system = planned("new_system", name="QA future "+suffix, description="Future IS")
        segment = planned("new_segment", name="QA future VLAN "+suffix, kind="vlan", description="Future network")
        users = identities(client, monkeypatch)
        actor = users["architect"]
        before = registries(client)
        saved = put(client, decision, [system, segment], required_services=["business_owner"])
        assert saved.status_code == 200, saved.text
        row = saved.json()
        comment = client.post(uri+"/comments", json={"body": "Check future segment", "anchor_kind": "new_segment", "anchor_id": segment["id"]})
        assert comment.status_code == 201, comment.text
        assert client.get(uri, headers=actor).json()["comments"][0]["anchor_id"] == segment["id"]
        adr = client.get(uri+"/adr", headers=actor).json()
        assert {"scope": "proposed", "kind": "system", "id": system["id"]} in adr["affected"]
        assert {"scope": "proposed", "kind": "segment", "id": segment["id"]} in adr["affected"]
        published = publish(client, row, users)
        assert registries(client) == before
        report = health(client, uri, actor)
        assert report["checks"] == []
        assert [x["result"] for x in report["new_checks"]] == ["unmapped", "unmapped"]
        assert not report["implementation"]["can_confirm"]
        # Simulate externally registered facts; names alone do not count.
        actual_system = created(client, "/api/objects", {"kind": "system", **system["fields"]})
        wrong_segment = created(client, "/api/networks", {"kind": "vrf", "name": "Wrong "+suffix})
        exact_segment = created(client, "/api/networks", segment["fields"])
        after = registries(client)
        assert not health(client, uri, actor)["implementation"]["can_confirm"]
        def mapping(item, actual):
            return {"kind": item["kind"], "proposal_id": item["id"], "actual_id": actual["id"]}
        def preview(mappings):
            return advance(client, "reconciliation", published, actor, mappings=mappings)
        assert preview([mapping(system, anchor)]).status_code == 422
        assert preview([mapping(system, actual_system), mapping(segment, wrong_segment)]).json()["new_checks"][1]["result"] == "differs"
        exact = [mapping(system, actual_system), mapping(segment, exact_segment)]
        assert preview(exact).json()["implementation"]["can_confirm"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "networks")
            partial = preview(exact).json()
            assert len(partial["new_checks"]) == 1
            assert not partial["implementation"]["can_confirm"]
            assert advance(client, "implementation-confirmation", published, actor, mappings=exact).status_code == 409
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"], "systems")
            scoped.delitem(ROLE_ACCESS["architect"], "networks")
            hidden = preview(exact).json()
            assert "new_checks" not in hidden  # Do not signal hidden new objects.
            assert not hidden["implementation"]["can_confirm"]
        receipt = advance(client, "implementation-confirmation", published, actor, mappings=exact)
        assert receipt.status_code == 200, receipt.text
        assert advance(client, "implementation-confirmation", published, actor, mappings=exact).json() == receipt.json()
        assert health(client, uri, actor)["implementation"]["matches_now"]
        assert registries(client) == after
