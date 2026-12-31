"""Project NICs are isolated, typed references until explicit canonical reconciliation."""
from uuid import uuid4

from fastapi.testclient import TestClient
from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, created, infrastructure, put
from test_new_decision_business_links import advance, identities
from test_decision_proposed_architecture import planned, registries
from test_decision_proposed_system_placement import vm


def test_planned_nic_validation_preservation_and_scope(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        anchor, remote, live, outside, _, decision = infrastructure(client)
        uri = "/api/technical-decisions/"+decision["id"]
        segment = planned("new_segment", name="Future VLAN", kind="vlan")
        component = vm(anchor["id"], "Future component")
        nic = planned("new_nic", name=" eth0 ", item_id=component["id"], vlan_id=segment["id"], ip_address="192.0.2.1/24")
        old = registries(client)
        def submit(changes, components=[component]):
            return put(client, decision, changes, proposed_vms=components)
        unrelated = created(client, "/api/networks", {"name":"Outside "+uuid4().hex,"kind":"zone"})
        old = registries(client)
        for changes, components in [
            ([nic], [component]), ([segment,nic], []),
            ([segment,{**nic,"fields":{**nic["fields"],"item_id":outside["id"]}}], [component]),
            ([segment,{**nic,"fields":{**nic["fields"],"vlan_id":"","zone_id":segment["id"]}}], [component]),
            ([segment,{**nic,"fields":{**nic["fields"],"zone_id":unrelated["id"]}}], [component]),
            ([segment,{**nic,"fields":{**nic["fields"],"ip_address":"999.0.0.1"}}], [component]),
            ([segment,{**nic,"fields":{**nic["fields"],"item_id":"bad"}}], [component]),
            ([segment,nic,{**nic,"id":str(uuid4()),"fields":{**nic["fields"],"name":"ETH0"}}], [component]),
            ([segment,{**nic,"id":component["id"]}], [component]),
        ]:
            rejected=submit(changes,components)
            assert rejected.status_code == 422, rejected.text
        assert client.get(uri).json()["revision"] == decision["revision"]
        saved=submit([segment,{**nic,"before":{"name":"forged"},"after":{"name":"forged"}}])
        assert saved.status_code==200,saved.text
        row=saved.json()
        change=row["existing_changes"][1]
        assert change["before"]=={} and change["after"]["name"]=="eth0"
        assert change["after"]["item_id"]==component["id"]
        assert change["after"]["zone_id"]=="" and change["after"]["vrf_id"]==""
        assert registries(client)==old
        assert put(client,row,[nic],proposed_vms=[component]).status_code==422
        assert put(client,row,[segment,nic],proposed_vms=[]).status_code==422
        assert client.put(uri,json={"title":row["title"],"expected_revision":row["revision"],"proposed_vms":[]}).status_code==422
        same=client.put(uri,json={"title":row["title"],"expected_revision":row["revision"],"proposed_vms":row["proposed_vms"]})
        assert same.status_code==200,same.text
        row=same.json()
        assert row["existing_changes"][1]==change
        comment=client.post(uri+"/comments",json={"body":"Network proposal","anchor_kind":"new_nic","anchor_id":nic["id"]})
        assert comment.status_code==201
        users=identities(client,monkeypatch)
        actor=users["architect"]
        for layer in ("infrastructure","networks","systems"):
            with monkeypatch.context() as scoped:
                scoped.delitem(ROLE_ACCESS["architect"],layer)
                visible=client.get(uri,headers=actor).json()
                assert nic["id"] not in [c["id"] for c in visible["existing_changes"]]
                assert not visible["comments"]
                assert client.put(uri,headers=actor,json={"title":row["title"],"expected_revision":row["revision"],"existing_changes":[segment],"proposed_vms":[component]}).status_code==403
                assert client.post(uri+"/comments",headers=actor,json={"body":"Hidden","anchor_kind":"new_nic","anchor_id":nic["id"]}).status_code==403
                assert nic["id"] not in [ref["id"] for ref in client.get(uri+"/adr",headers=actor).json()["affected"]]
        assert registries(client)==old


def test_planned_nic_explicit_reconciliation_and_immutable_receipt(monkeypatch):
    with TestClient(app,headers=ADMIN) as client:
        anchor, remote, live, outside, _, decision = infrastructure(client)
        uri="/api/technical-decisions/"+decision["id"]
        suffix=uuid4().hex
        segment=planned("new_segment",name="Future zone "+suffix,kind="zone")
        segment["geometry"]={"x":0,"y":0,"width":500,"height":220}
        future=planned("new_system",name="Future IS "+suffix)
        component=vm(future["id"],"Future VM "+suffix)
        nic=planned("new_nic",name="eth0",item_id=component["id"],zone_id=segment["id"],ip_address="2001:db8::1/64")
        users=identities(client,monkeypatch); actor=users["architect"]
        baseline=registries(client)
        saved=put(client,decision,[future,segment,nic],proposed_vms=[component],required_services=["business_owner"])
        assert saved.status_code==200,saved.text
        submitted=advance(client,"submit",saved.json()); assert submitted.status_code==200,submitted.text
        approved=advance(client,"review",submitted.json(),users["business_owner"],verdict="approved"); assert approved.status_code==200,approved.text
        pub=advance(client,"publish",approved.json(),actor); assert pub.status_code==200,pub.text
        row=pub.json()
        assert registries(client)==baseline
        sys=created(client,"/api/objects",{"kind":"system","name":future["fields"]["name"]})
        network=created(client,"/api/networks",segment["fields"])
        actual=created(client,"/api/infra",{"kind":"vm","name":component["name"],"system_id":sys["id"]})
        actual_nic=created(client,"/api/network-interfaces",{"name":"eth0","item_id":actual["id"],"zone_id":network["id"],"ip_address":"2001:db8::1/64"})
        wrong_nic=created(client,"/api/network-interfaces",{"name":"eth0","item_id":outside["id"],"zone_id":network["id"],"ip_address":"2001:db8::1/64"})
        pairs=[{"kind":kind,"proposal_id":proposal["id"],"actual_id":registered["id"]} for kind,proposal,registered in
               [("new_system",future,sys),("new_segment",segment,network),("vm",component,actual),("new_nic",nic,actual_nic)]]
        original=registries(client)
        def preview(mappings):
            response=advance(client,"reconciliation",row,actor,mappings=mappings)
            assert response.status_code==200,response.text
            report=response.json()
            return report,next(c for c in report["new_checks"] if c["id"]==nic["id"])
        for mappings in ([],pairs[1:],pairs[:1]+pairs[2:],pairs[:2]+pairs[3:],
                         pairs[:3]+[{**pairs[3],"actual_id":wrong_nic["id"]}]):
            report,check=preview(mappings)
            assert check["result"]!="matches" and not report["implementation"]["can_confirm"]
        report,check=preview(pairs)
        assert check["result"]=="matches" and report["implementation"]["can_confirm"]
        network_check=next(c for c in report["new_checks"] if c["id"]==segment["id"])
        assert network_check["result"]=="matches"
        assert "geometry" not in {f["key"] for f in network_check["fields"]}
        assert put(client,row,[{**segment,"geometry":None},future,nic],proposed_vms=[component]).status_code==409
        assert {field["key"]:field["planned"] for field in check["fields"]}["item_id"]==actual["id"]
        assert {field["key"]:field["planned"] for field in check["fields"]}["zone_id"]==network["id"]
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["architect"],"networks")
            report=advance(client,"reconciliation",row,actor,mappings=pairs).json()
            assert nic["id"] not in [c["id"] for c in report["new_checks"]]
            assert not report["implementation"]["can_confirm"]
        assert advance(client,"implementation-confirmation",row,actor,mappings=pairs).status_code==200
        assert registries(client)==original
        frozen=client.get(uri).json()
        assert next(c for c in frozen["existing_changes"] if c["id"]==nic["id"])["after"]["zone_id"]==segment["id"]


def test_planned_nic_on_existing_component_and_existing_segment_drift():
    with TestClient(app,headers=ADMIN) as client:
        anchor, remote, live, outside, _, decision = infrastructure(client)
        uri="/api/technical-decisions/"+decision["id"]
        zone=created(client,"/api/networks",{"name":"QA eligible "+uuid4().hex,"kind":"zone"})
        registered=created(client,"/api/network-interfaces",{"name":"eth0","item_id":live["id"],"zone_id":zone["id"]})
        nic=planned("new_nic",name="eth1",item_id=live["id"],zone_id=zone["id"])
        old=registries(client)
        assert put(client,decision,[{**nic,"fields":{**nic["fields"],"name":"ETH0"}}]).status_code==409
        assert put(client,decision,[{**nic,"id":registered["id"]}]).status_code==409
        saved=put(client,decision,[nic])
        assert saved.status_code==200,saved.text
        row=saved.json()
        assert registries(client)==old
        # A separate synthetic inventory action changes the network kind binding.
        changed=client.put("/api/network-interfaces/"+registered["id"],json={"name":"eth0","item_id":live["id"]})
        assert changed.status_code==200,changed.text
        assert advance(client,"submit",row).status_code==409
        assert client.get(uri).json()["status"]=="draft"
        assert client.get(uri).json()["existing_changes"][0]["after"]["zone_id"]==zone["id"]
