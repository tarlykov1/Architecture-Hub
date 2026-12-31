"""Canonical architecture dossier: scope, immutable export and safe text."""
from hashlib import sha256
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from app.main import app, InfrastructureItem, SessionLocal
from test_existing_decision_changes import ADMIN, created
from test_cmdb_registry import metadata, VIEWER
from test_decision_reconciliation import audit_count


def test_architecture_document_reads_canonical_ids_and_respects_grants():
    with TestClient(app,headers=ADMIN) as client:
        suffix=uuid4().hex
        system=created(client,"/api/objects",{"name":"Dossier "+suffix,"kind":"system",
            "description":"<script>alert(1)</script> | test [link](https://example.test)",
            "attributes":{"private_note":"NOT-FOR-DOCUMENT-"+suffix}})
        external=created(client,"/api/objects",{"name":"Peer "+suffix,"kind":"system"})
        component=created(client,"/api/infra",{"name":"Component "+suffix,"system_id":system["id"],"kind":"vm",
            "details":{"environment":"PROD","secret":"NOT-FOR-DOCUMENT-"+suffix}})
        peer=created(client,"/api/infra",{"name":"Peer VM "+suffix,"system_id":external["id"],"kind":"vm"})
        other=created(client,"/api/infra",{"name":"Unrelated "+suffix,"system_id":external["id"],"kind":"vm"})
        relation=created(client,"/api/relations",{"source_id":system["id"],"target_id":external["id"],"kind":"integrates_with"})
        flow=created(client,"/api/flows",{"name":"Exchange "+suffix,"source_id":component["id"],"target_id":peer["id"],"protocol":"HTTPS","port":"443","verification":"assumed"})
        unrelated=created(client,"/api/flows",{"name":"Unrelated flow "+suffix,"source_id":peer["id"],"target_id":other["id"],"protocol":"TCP","port":"80"})
        zone=created(client,"/api/networks",{"name":"Zone "+suffix,"kind":"zone","verification":"verified"})
        nic=created(client,"/api/network-interfaces",{"name":"eth0","item_id":component["id"],"zone_id":zone["id"],"ip_address":"192.0.2.10"})
        category=created(client,"/api/business/categories",{"name":"Category "+suffix})
        process=created(client,"/api/business/processes",{"name":"Process "+suffix,"category_id":category["id"]})
        link=created(client,"/api/business/system-links",{"process_id":process["id"],"system_id":system["id"],"role":"supporting"})
        tech=created(client,f"/api/systems/{system['id']}/technologies",{"name":"Python","category":"runtime","version":"3.12","source":"Manual source"})
        from app.knowledge import KnowledgeLink
        with SessionLocal() as db:
            wiki=KnowledgeLink(entity_type="system",entity_id=UUID(system["id"]),wiki_page_id=101,
                               wiki_path="local-fixture",title="Knowledge "+suffix,relation_type="documentation")
            db.add(wiki);db.flush();wiki_id=str(wiki.id);db.commit()
        key="system:"+system["id"]
        assert client.put("/api/cmdb/records/"+key,json=metadata(source_system="QA Source")).status_code==200
        assert client.post("/api/cmdb/records/"+key+"/verify",json={"expected_revision":1,"evidence":"Synthetic check"}).status_code==200
        uri=f"/api/systems/{system['id']}/architecture-document"
        before=audit_count()
        first=client.get(uri)
        assert first.status_code==200,first.text
        assert first.headers["cache-control"]=="private, no-store"
        data=first.json()
        assert data["system_id"]==system["id"]
        text=data["markdown"]
        body=text.split("\n---\nСформировано",1)[0]
        assert sha256(body.encode()).hexdigest()==data["fingerprint"]
        assert client.get(uri).json()["fingerprint"]==data["fingerprint"]
        for item in (system,component,peer,relation,flow,zone,nic,process,link,tech):
            assert item["id"] in text
        for item in (other,unrelated):
            assert item["id"] not in text
        assert "NOT-FOR-DOCUMENT" not in text
        assert "<script>" not in text and "&#60;script&#62;" in text
        assert "192.0.2.10" in text and "2 | QA Source | verified" in text
        assert wiki_id in text and "Knowledge "+suffix in text
        viewer=client.get(uri,headers=VIEWER)
        assert viewer.status_code==200,viewer.text
        limited=viewer.json()["markdown"]
        for item in (component,peer,flow,zone,nic,other,unrelated):
            assert item["id"] not in limited
        assert "192.0.2.10" not in limited and wiki_id not in limited
        assert "Не включено: недостаточно прав" in limited
        assert process["id"] in limited
        assert viewer.json()["fingerprint"]!=data["fingerprint"]
        assert client.get(uri,headers={"Authorization":"Bearer invalid"}).status_code==401
        assert client.get(f"/api/systems/{uuid4()}/architecture-document").status_code==404
        assert audit_count()==before
        with SessionLocal() as db:
            db.get(InfrastructureItem,UUID(other["id"])).name="Unrelated modified"
            db.commit()
        assert client.get(uri).json()["fingerprint"]==data["fingerprint"]
        with SessionLocal() as db:
            db.get(InfrastructureItem,UUID(component["id"])).details={"environment":"TEST"}
            db.commit()
        changed=client.get(uri).json()
        assert changed["fingerprint"]!=data["fingerprint"] and "TEST" in changed["markdown"]
