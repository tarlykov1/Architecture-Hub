"""Impact context uses canonical references without claiming new dependencies."""
from uuid import uuid4

from fastapi.testclient import TestClient

from app.access import ROLE_ACCESS
from app.main import app
from test_cmdb import ADMIN, VIEWER, create


def test_context_is_bounded_to_paths_and_respects_layer_permissions(monkeypatch):
    with TestClient(app) as client:
        tag = uuid4().hex[:8]
        system = create(client, "/api/objects", {"kind": "system", "name": "QA-WORK-U" + tag})
        other = create(client, "/api/objects", {"kind": "system", "name": "QA-WORK-V" + tag})
        unrelated = create(client, "/api/objects", {"kind": "system", "name": "QA-WORK-W" + tag})
        a = create(client, "/api/infra", {"system_id": system["id"], "name": "QA-WORK A", "kind": "vm"})
        b = create(client, "/api/infra", {"system_id": other["id"], "name": "QA-WORK B", "kind": "service",
                                        "details": {"criticality": "high"}})
        c = create(client, "/api/infra", {"system_id": unrelated["id"], "name": "QA-WORK C", "kind": "vm"})
        flow = create(client, "/api/flows", {"source_id": a["id"], "target_id": b["id"], "name": "QA-WORK primary",
                                           "protocol": "HTTPS", "port": "443", "verification": "verified",
                                           "data_description": "PRIVATE-DESCRIPTION-DO-NOT-EXPORT"})
        unrelated_flow = create(client, "/api/flows", {"source_id": b["id"], "target_id": c["id"],
                                                       "name": "QA-WORK beyond depth"})
        category = create(client, "/api/business/categories", {"name": "QA-WORK-"+tag})
        process = create(client, "/api/business/processes", {"category_id": category["id"], "name": "QA-WORK Process"})
        private = create(client, "/api/data-attributes", {"code": "qa.private."+tag, "name": "QA-WORK field",
                                                          "sensitivity": "personal", "description": "PRIVATE-FIELD-DESCRIPTION"})
        global_attr = create(client, "/api/data-attributes", {"code": "qa.global."+tag, "name": "QA-WORK global"})
        use = create(client, "/api/flow-data-uses", {"flow_id": flow["id"], "attribute_id": private["id"],
                                                     "process_id": process["id"], "consumer_system_id": other["id"],
                                                     "verification": "assumed"})
        shared = create(client, "/api/flow-data-uses", {"flow_id": flow["id"], "attribute_id": global_attr["id"],
                                                        "verification": "verified"})
        other_use = create(client, "/api/flow-data-uses", {"flow_id": unrelated_flow["id"], "attribute_id": private["id"]})
        step_id = str(uuid4())
        step = client.put("/api/business/process-passports/"+process["id"], headers=ADMIN, json={
            "expected_revision":0,"steps":[{"id":step_id,"name":"QA-WORK process step","system_id":system["id"],
                                          "component_id":a["id"],"flow_id":flow["id"],"attribute_ids":[private["id"]]}]})
        assert step.status_code == 200, step.text
        zone = create(client, "/api/networks", {"name": "QA-WORK Zone "+tag, "kind": "zone", "verification": "verified"})
        vlan = create(client, "/api/networks", {"name": "QA-WORK VLAN "+tag, "kind": "vlan"})
        nic = create(client, "/api/network-interfaces", {"item_id": a["id"], "name": "QA-WORK eth0",
                                                        "ip_address":"192.0.2.12/24","zone_id":zone["id"],"vlan_id":vlan["id"]})
        other_nic = create(client, "/api/network-interfaces", {"item_id": c["id"], "name": "QA-WORK remote"})
        fw = create(client, "/api/network-assets", {"name": "QA-WORK firewall "+tag,"kind":"firewall",
                                                    "verification":"assumed","address":"192.0.2.99"})
        hops = client.put("/api/flows/"+flow["id"]+"/network-path",headers=ADMIN,json=[
            {"asset_id":fw["id"],"position":0,"verification":"assumed","notes":"PRIVATE-HOP-NOTE"},
            {"segment_id":zone["id"],"position":1,"verification":"verified"}])
        assert hops.status_code == 200, hops.text
        before = {path:client.get(path,headers=ADMIN).json() for path in
                  ("/api/objects","/api/infra","/api/flows","/api/flow-data-uses","/api/network-interfaces")}
        params = {"ci_id":"component:"+a["id"],"depth":1,"include_context":True}
        response = client.get("/api/cmdb/impact",headers=ADMIN,params=params)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "private, no-store"
        result = response.json()
        context = result["context"]
        assert context["root_id"] == params["ci_id"] and context["depth"] == 1
        assert context["direction"] == "downstream"
        assert {node["node"]["id"] for node in result["affected"]} == {"component:"+b["id"],"system:"+system["id"]}
        assert [x["id"] for x in context["flows"]] == [flow["id"]]
        assert {x["id"] for x in context["data_uses"]} == {use["id"], shared["id"]}
        assert [x["id"] for x in context["interfaces"]] == [nic["id"]]
        assert {x["id"] for x in context["interfaces"][0]["segments"]} == {zone["id"],vlan["id"]}
        assert [x["object_id"] for x in context["declared_hops"]] == [fw["id"],zone["id"]]
        assert [x["id"] for x in context["services"]] == ["component:"+b["id"]]
        assert [x["id"] for x in context["processes"]] == [process["id"]]
        assert {x["ref"] for x in context["processes"][0]["evidence"]} == {"flow-use:"+use["id"],"step:"+step_id}
        assert {"code":"interface_not_registered","ref":"component:"+b["id"]} in context["gaps"]
        assert {"code":"registered_high_criticality","ref":"component:"+b["id"]} in context["gaps"]
        assert {"code":"attribute_mapping_unverified","ref":"flow-use:"+use["id"]} in context["gaps"]
        assert {"code":"flow_protection_unknown","ref":"flow:"+flow["id"]} in context["gaps"]
        for hidden in [other_nic["id"],other_use["id"],unrelated_flow["id"],c["id"],
                       "192.0.2.12","192.0.2.99","PRIVATE-"]:
            assert hidden not in str(context)
        restricted = client.get("/api/cmdb/impact",headers=VIEWER,params=params).json()["context"]
        assert restricted["scope"]["flows"] == "restricted" and restricted["scope"]["networks"] == "restricted"
        for field in ("data_uses","interfaces","declared_hops","flows","services"):
            assert restricted[field] == []
        assert private["id"] not in str(restricted) and nic["id"] not in str(restricted)
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS["admin"],"business")
            partial=client.get("/api/cmdb/impact",headers=ADMIN,params=params).json()["context"]
            assert partial["scope"]["business"]=="restricted" and partial["processes"]==[]
            assert [x["id"] for x in partial["data_uses"]]==[shared["id"]]
            assert process["id"] not in str(partial) and use["id"] not in str(partial)
        with monkeypatch.context() as scoped:
            scoped.setitem(app.state._state,"arch_hub_open_access",True)
            assert client.get("/api/cmdb/impact",params=params).json()["context"] is None
        assert "context" not in client.get("/api/cmdb/impact",headers=ADMIN,params={"ci_id":params["ci_id"]}).json()
        reverse=client.get("/api/cmdb/impact",headers=ADMIN,params={**params,"ci_id":"component:"+b["id"],"direction":"upstream"}).json()["context"]
        assert [x["id"] for x in reverse["flows"]]==[flow["id"]]
        assert reverse["direction"]=="upstream"
        assert {path:client.get(path,headers=ADMIN).json() for path in before}==before
