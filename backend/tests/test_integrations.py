"""Regression tests: KIS importer, knowledge links and Wiki.js GraphQL adapter."""
from base64 import b64encode
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile, ZIP_DEFLATED
from unittest.mock import patch
import json

from fastapi.testclient import TestClient
from app.main import app

ADMIN={"Authorization":"Bearer ci-admin-token-123456789012345678901234"}
VIEWER={"Authorization":"Bearer ci-viewer-token-123456789012345678901234"}

def _xlsx(system_name):
    ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    def sheet(rows):
        content="".join('<row r="%s">%s</row>'%(i,"".join('<c r="%s%s" t="inlineStr"><is><t>%s</t></is></c>'%(k,i,v) for k,v in cols.items())) for i,cols in rows)
        return '<worksheet xmlns="%s"><sheetData>%s</sheetData></worksheet>'%(ns,content)
    workbook='<workbook xmlns="%s" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="ИС" sheetId="1" r:id="rId1"/><sheet name="ВМ" sheetId="2" r:id="rId2"/><sheet name="СУБД" sheetId="3" r:id="rId3"/></sheets></workbook>'%ns
    rels='<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+''.join('<Relationship Id="rId%s" Target="worksheets/sheet%s.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/>'%(i,i) for i in range(1,4))+'</Relationships>'
    output=BytesIO()
    with ZipFile(output,"w",ZIP_DEFLATED) as z:
        z.writestr("xl/workbook.xml",workbook)
        z.writestr("xl/_rels/workbook.xml.rels",rels)
        z.writestr("xl/worksheets/sheet1.xml",sheet([(7,{"C":"Название ИС","D":system_name})]))
        # Blank DNS must not crash import.
        z.writestr("xl/worksheets/sheet2.xml",sheet([(6,{"C":"PROD","D":"Application VM"}),(7,{"C":"TEST","D":"Second VM","E":"vm-test.local"})]))
        z.writestr("xl/worksheets/sheet3.xml",sheet([(7,{"C":"PostgreSQL","D":"PROD","E":"database-1"})]))
    return b64encode(output.getvalue()).decode()

def test_kis_preview_import_idempotent_with_blank_dns():
    name="CI-KIS-"+uuid4().hex[:10]
    payload={"filename":"test.xlsx","content_base64":_xlsx(name)}
    with TestClient(app) as client:
        assert client.post("/api/kis/preview",json=payload,headers=VIEWER).status_code==403
        preview=client.post("/api/kis/preview",json=payload,headers=ADMIN)
        assert preview.status_code==200,preview.text
        assert preview.json()["preview"]["system_name"]==name
        created=client.post("/api/kis/import",json=payload,headers=ADMIN)
        assert created.status_code==200,created.text
        assert created.json()["created_systems"]==1
        assert created.json()["created_vms"]==2
        assert created.json()["created_databases"]==1
        again=client.post("/api/kis/import",json=payload,headers=ADMIN)
        assert again.status_code==200
        assert again.json()["created_systems"]==0
        assert again.json()["created_vms"]==0

def test_knowledge_link_lifecycle():
    with TestClient(app) as client:
        system=client.post("/api/objects",headers=ADMIN,json={"name":"KB-"+uuid4().hex[:8],"kind":"system"}).json()
        params={"entity_type":"system","entity_id":system["id"]}
        assert client.get("/api/knowledge/links",params=params,headers=VIEWER).status_code==403
        payload={**params,"wiki_page_id":42,"wiki_path":"ru/ИС/test","title":"Инструкция"}
        link=client.post("/api/knowledge/links",json=payload,headers=ADMIN)
        assert link.status_code==201,link.text
        assert client.post("/api/knowledge/links",json=payload,headers=ADMIN).status_code==409
        links=client.get("/api/knowledge/links",params=params,headers=ADMIN)
        assert len(links.json())==1
        assert links.json()[0]["title"]=="Инструкция"
        assert client.delete("/api/knowledge/links/"+link.json()["id"],headers=ADMIN).status_code==204
        assert client.get("/api/knowledge/links",params=params,headers=ADMIN).json()==[]

class _FakeResponse:
    def __enter__(self): return self
    def __exit__(self,*args): return False
    def read(self,*args):
        return json.dumps({"data":{"pages":{"list":[{"id":7,"title":"Битрикс24","path":"ИС/Битрикс24","locale":"ru","description":""}]}}}).encode()

def test_wiki_search_uses_mock_not_real_service(monkeypatch):
    monkeypatch.setenv("WIKI_API_TOKEN","ci-placeholder-token-not-secret")
    with patch("app.knowledge.urllib.request.urlopen",return_value=_FakeResponse()) as urlopen:
        with TestClient(app) as client:
            response=client.get("/api/knowledge/pages?query=битрикс",headers=ADMIN)
            assert response.status_code==200,response.text
            assert len(response.json())==1
            assert response.json()[0]["title"]=="Битрикс24"
            assert urlopen.call_count==1


def test_wiki_links_are_scoped_to_canonical_owner_and_safe_paths(monkeypatch):
    from app.main import SessionLocal
    from app.knowledge import KnowledgeLink
    from uuid import UUID
    monkeypatch.setenv("WIKI_PUBLIC_URL","https://wiki.example.test")
    with TestClient(app) as client:
        def create(path,data):
            result=client.post(path,json=data,headers=ADMIN)
            assert result.status_code==201,result.text
            return result.json()
        system=create("/api/objects",{"name":"QA-WORK Wiki owner "+uuid4().hex,"kind":"system"})
        component=create("/api/infra",{"name":"QA-WORK Component","system_id":system["id"],"kind":"vm"})
        destination=create("/api/infra",{"name":"QA-WORK Target","system_id":system["id"],"kind":"vm"})
        flow=create("/api/flows",{"name":"QA-WORK flow","source_id":component["id"],"target_id":destination["id"]})
        segment=create("/api/networks",{"name":"QA-WORK zone "+uuid4().hex,"kind":"zone"})
        owners=[("system",system),("component",component),("flow",flow),("segment",segment)]
        links=[]
        for kind,entity in owners:
            params={"entity_type":kind,"entity_id":entity["id"]}
            payload={**params,"wiki_page_id":77,"wiki_path":"ru/Справка","title":"Synthetic article"}
            link=create("/api/knowledge/links",payload)
            rows=client.get("/api/knowledge/links",params=params,headers=ADMIN).json()
            assert len(rows)==1 and rows[0]["id"]==link["id"]
            assert rows[0]["entity_type"]==kind and rows[0]["entity_id"]==entity["id"]
            assert rows[0]["url"]=="https://wiki.example.test/i/77"
            assert client.post("/api/knowledge/links",json=payload,headers=ADMIN).status_code==409
            assert client.get("/api/knowledge/links",params=params,headers=VIEWER).status_code==403
            links.append((params,link))
        from app.access import ROLE_ACCESS
        with monkeypatch.context() as limited:
            limited.delitem(ROLE_ACCESS["admin"],"networks")
            network_params,network_link=links[3]
            assert client.get("/api/knowledge/links",params=network_params,headers=ADMIN).status_code==403
            assert client.delete("/api/knowledge/links/"+network_link["id"],params=network_params,headers=ADMIN).status_code==403
        # A stale UI carrying an ID from another owner cannot delete it.
        first_params,first_link=links[0]
        second_params,second_link=links[1]
        assert client.delete("/api/knowledge/links/"+first_link["id"],params=second_params,headers=ADMIN).status_code==409
        assert client.delete("/api/knowledge/links/"+first_link["id"],params={"entity_type":"system"},headers=ADMIN).status_code==422
        assert client.delete("/api/knowledge/links/"+first_link["id"],params=first_params,headers=VIEWER).status_code==403
        assert client.get("/api/knowledge/links",params=first_params,headers=ADMIN).json()[0]["id"]==first_link["id"]
        assert client.delete("/api/knowledge/links/"+first_link["id"],params=first_params,headers=ADMIN).status_code==204
        assert client.get("/api/knowledge/links",params=first_params,headers=ADMIN).json()==[]
        assert client.get("/api/knowledge/links",params=second_params,headers=ADMIN).json()[0]["id"]==second_link["id"]
        for n,path in enumerate(("ru/../a","ru/%2e%2e/a","ru/%252e%252e/a","%2f%2fevil.example","ru/%5c%5cevil","https://evil.example/x","ru/a?token=x","ru/a#x","ru/%00")):
            data={**second_params,"wiki_page_id":100+n,"wiki_path":path,"title":"Denied"}
            assert client.post("/api/knowledge/links",json=data,headers=ADMIN).status_code==422,path
        from concurrent.futures import ThreadPoolExecutor
        duplicate={**second_params,"wiki_page_id":800,"wiki_path":"ru/concurrent","title":"Race"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes=list(pool.map(lambda _:client.post("/api/knowledge/links",json=duplicate,headers=ADMIN).status_code,range(2)))
        assert sorted(outcomes)==[201,409]
        # A bad legacy path is visible as metadata but never emitted as a URL.
        with SessionLocal() as db:
            row=KnowledgeLink(entity_type="component",entity_id=UUID(component["id"]),wiki_page_id=900,
                              wiki_path="ru/%2e%2e/unsafe",title="Legacy unsafe")
            db.add(row);db.commit()
        result=client.get("/api/knowledge/links",params=second_params,headers=ADMIN).json()
        assert next(row for row in result if row["wiki_page_id"]==900)["url"] is None
        assert next(row for row in result if row["wiki_page_id"]==77)["url"]=="https://wiki.example.test/i/77"


def test_wiki_search_canonical_locale_and_no_unsafe_path(monkeypatch):
    monkeypatch.setenv("WIKI_API_TOKEN","ci-placeholder-token-not-secret")
    monkeypatch.setenv("WIKI_PUBLIC_URL","https://wiki.example.test")
    class Response(_FakeResponse):
        def read(self,*args):
            return json.dumps({"data":{"pages":{"list":[
                {"id":7,"title":"Valid","path":"ИС/Битрикс24","locale":"ru"},
                {"id":8,"title":"No locale","path":"page","locale":""},
                {"id":9,"title":"Unsafe","path":"%2e%2e/secret","locale":"ru"}
            ]}}}).encode()
    with patch("app.knowledge.urllib.request.urlopen",return_value=Response()):
        with TestClient(app) as client:
            response=client.get("/api/knowledge/pages",headers=ADMIN)
            assert response.status_code==200,response.text
            data=response.json()
            assert [row["id"] for row in data]==[7,8]
            assert data[0]["wiki_path"]=="ru/ИС/Битрикс24"
            assert data[1]["wiki_path"]=="page"  # not "en/page" or "/page"
            assert [row["url"] for row in data]==["https://wiki.example.test/i/7","https://wiki.example.test/i/8"]


def test_wiki_id_links_survive_moved_article_and_preserve_local_snapshot(monkeypatch):
    monkeypatch.setenv("WIKI_API_TOKEN","ci-placeholder-token-not-secret")
    monkeypatch.setenv("WIKI_PUBLIC_URL","https://wiki.example.test/kb/")
    class Moved(_FakeResponse):
        def read(self,*args):
            return json.dumps({"data":{"pages":{"list":[
                {"id":7,"title":"New title","path":"new/location","locale":"ru"},
                {"id":8,"title":"Old path reused","path":"old/location","locale":"ru"},
                {"id":False,"title":"Invalid","path":"invalid","locale":"ru"},
                {"id":2147483648,"title":"Invalid range","path":"invalid","locale":"ru"}
            ]}}}).encode()
    with TestClient(app) as client:
        system=client.post("/api/objects",headers=ADMIN,json={"name":"QA-WORK Wiki move "+uuid4().hex,"kind":"system"}).json()
        params={"entity_type":"system","entity_id":system["id"]}
        payload={**params,"wiki_page_id":7,"wiki_path":"ru/old/location","title":"Old title"}
        for invalid in [True,0,-1,"7",7.5,2147483648,10**40]:
            assert client.post("/api/knowledge/links",headers=ADMIN,json={**payload,"wiki_page_id":invalid}).status_code==422
        link=client.post("/api/knowledge/links",headers=ADMIN,json=payload)
        assert link.status_code==201
        href="https://wiki.example.test/kb/i/7"
        before=client.get("/api/knowledge/links",headers=ADMIN,params=params).json()
        assert before[0]["url"]==href
        assert before[0]["wiki_path"]=="ru/old/location"
        with patch("app.knowledge.urllib.request.urlopen",return_value=Moved()) as upstream:
            pages=client.get("/api/knowledge/pages",headers=ADMIN).json()
            assert [(p["id"],p["url"],p["wiki_path"]) for p in pages]==[
                (7,href,"ru/new/location"),(8,"https://wiki.example.test/kb/i/8","ru/old/location")]
            # Rename/move does not change local identity or its metadata snapshot.
            assert client.get("/api/knowledge/links",headers=ADMIN,params=params).json()==before
            assert upstream.call_count==1
            assert client.post("/api/knowledge/links",headers=ADMIN,json={**payload,"wiki_path":"ru/new/location","title":"New title"}).status_code==409
        assert client.get("/api/knowledge/links",headers=VIEWER,params=params).status_code==403
        monkeypatch.setenv("WIKI_PUBLIC_URL","https://user:password@wiki.example.test/kb")
        assert client.get("/api/knowledge/links",headers=ADMIN,params=params).json()[0]["url"] is None
