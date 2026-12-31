"""A drafted segment frame changes presentation, not topology."""
from fastapi.testclient import TestClient
from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, infrastructure, put
from test_new_decision_business_links import identities
from test_decision_proposed_architecture import planned, registries
from test_decision_proposed_system_placement import vm


def test_project_network_geometry_isolated_revisioned_and_legacy_safe(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, _, _, _, _, decision = infrastructure(client)
        uri = "/api/technical-decisions/"+decision["id"]
        segment = planned("new_segment",name="Future frame",kind="vrf")
        component = vm(anchor["id"], "Future component")
        nic = planned("new_nic", name="eth0", item_id=component["id"], vrf_id=segment["id"])
        original = registries(client)
        geometry = {"x":-120,"y":30,"width":500,"height":220}
        def edit(row, changes):
            return put(client,row,changes,proposed_vms=[component])
        def assert_facts(row):
            a,b=row["existing_changes"]
            assert a["fields"]==a["after"]=={**segment["fields"],"description":""}
            assert a["before"]=={} and b["after"]["vrf_id"]==segment["id"]
            assert row["proposed_vms"][0]["id"]==component["id"]
            assert registries(client)==original
        for bad in [{**geometry,"width":100},{**geometry,"height":10001},{**geometry,"x":100001},{**geometry,"parent_id":component["id"]}]:
            assert edit(decision,[{**segment,"geometry":bad},nic]).status_code==422
        assert edit(decision,[segment,{**nic,"geometry":geometry}]).status_code==422
        assert client.get(uri).json()["revision"]==decision["revision"]
        saved=edit(decision,[{**segment,"geometry":geometry},nic])
        assert saved.status_code==200,saved.text
        row=saved.json();assert_facts(row)
        assert row["existing_changes"][0]["geometry"]==geometry
        assert client.get(uri).json()["existing_changes"][0]["geometry"]==geometry
        assert edit(decision,[segment,nic]).status_code==409
        legacy=edit(row,[segment,nic]);assert legacy.status_code==200,legacy.text
        row=legacy.json();assert_facts(row);assert row["existing_changes"][0]["geometry"]==geometry
        moved={**geometry,"x":10,"width":740}
        response=edit(row,[{**segment,"geometry":moved},nic]);assert response.status_code==200,response.text
        row=response.json();assert_facts(row);assert row["existing_changes"][0]["geometry"]==moved
        actor=identities(client,monkeypatch)["architect"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"],"networks")
            assert not client.get(uri,headers=actor).json()["existing_changes"]
            assert client.put(uri,headers=actor,json={"title":row["title"],"expected_revision":row["revision"],"proposed_vms":[component],"existing_changes":[{**segment,"geometry":geometry},nic]}).status_code==403
        assert client.get(uri).json()["existing_changes"][0]["geometry"]==moved
        reset=edit(row,[{**segment,"geometry":None},nic]);assert reset.status_code==200,reset.text
        assert "geometry" not in reset.json()["existing_changes"][0]
        assert_facts(reset.json())
