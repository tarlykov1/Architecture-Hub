from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as N
from uuid import uuid4
from fastapi.testclient import TestClient
from app.main import app
from app.technology_claims import technology_claims, system_claim_coverage
from test_system_technology_inventory import ADMIN, VIEWER, create


def test_exact_latest_field_claims_ties_missing_stale_and_scope():
    now = datetime.now(timezone.utc)
    t = N(id=uuid4(),system_id=uuid4(),component_id=uuid4(),version="1")
    sources=[N(id=uuid4(),name=f"Source {i}",enabled=i!=3) for i in range(5)]
    links=[N(source_id=s.id,target_type="component",target_id=t.component_id,relation_kind="monitors") for s in sources[:4]]
    def obs(i, days, value="", reachable=None, **kw):
        return N(**({"id":uuid4(),"technology_id":t.id,"system_id":t.system_id,
                     "source_id":sources[i].id,"observed_at":now-timedelta(days=days),
                     "observed_version":value,"reachable":reachable}|kw))
    rows=[obs(0,2,"old"),obs(0,1,"1"),obs(0,0,"",True),obs(1,1,"2",False),
          obs(1,1,"3"),obs(1,1,"3"),obs(2,8,"stale"),obs(3,0,"disabled"),obs(4,0,"unlinked"),
          obs(0,0,"foreign",system_id=uuid4()),obs(0,0,"other",technology_id=uuid4())]
    rows.extend(obs(0,0,"",True) for _ in range(301))
    result=technology_claims([t],rows,sources,links,now)[str(t.id)]
    assert result["version_disagreement"] and result["reachability_disagreement"] and result["passport_disagreement"]
    versions={c["value"]:c for c in result["claims"] if c["field"]=="version"}
    assert set(versions)=={"1","2","3","stale","disabled","unlinked"}
    assert not versions["stale"]["fresh"] and versions["stale"]["active"]
    assert not versions["disabled"]["active"] and not versions["unlinked"]["active"]
    assert len(result["claims"])==8
    assert technology_claims([t],list(reversed(rows)),sources,links,now)[str(t.id)]==result
    # No current discrepancy when competing observations become historical only.
    result=technology_claims([t],rows,sources,links[:1],now)[str(t.id)]
    assert not any(result[k] for k in ("version_disagreement","reachability_disagreement","passport_disagreement"))
    assert set(c["value"] for c in result["claims"] if c["field"]=="version")==set(versions)


def test_source_claims_real_api_read_only_filter_and_scope():
    with TestClient(app) as client:
        name="QA-source-claims-"+str(uuid4())
        system=create(client,"/api/objects",{"kind":"system","name":name})
        other=create(client,"/api/objects",{"kind":"system","name":name+"-other"})
        root="/api/systems/"+system["id"]
        tech=create(client,root+"/technologies",{"name":name,"category":"runtime","version":"v1","environment":"prod"})
        neighbor=create(client,root+"/technologies",{"name":name,"category":"runtime","version":"v1","environment":"test"})
        now=datetime.now(timezone.utc)
        reports=[]; links=[]
        for n,version,reachable in [(0,"distinct-v2",False),(1,"v1",True)]:
            source=create(client,"/api/monitoring/sources",{"name":name+str(n),"kind":"zabbix","base_url":"https://example.invalid","enabled":True})
            links.append(create(client,"/api/monitoring/links",{"source_id":source["id"],"target_type":"system","target_id":system["id"],"relation_kind":"monitors"}))
            reports.append(create(client,root+"/technologies/"+tech["id"]+"/observations",{"source_id":source["id"],"observed_at":(now-timedelta(minutes=2-n)).astimezone(timezone(timedelta(hours=3-n*8))).isoformat(),"observed_version":version,"reachable":reachable}))
        response=client.get(root+"/technology-source-claims",headers=VIEWER)
        assert response.status_code==200,response.text
        claims=response.json(); entry=claims[tech["id"]]
        assert entry["version_disagreement"] and entry["reachability_disagreement"] and entry["passport_disagreement"]
        assert {c["observation_id"] for c in entry["claims"]}=={p["id"] for p in reports}
        assert all(c["fresh"] and c["active"] for c in entry["claims"])
        assert {c["observed_at"] for c in entry["claims"]}=={(now-timedelta(minutes=2-n)).isoformat() for n in range(2)}
        assert claims[neighbor["id"]]["claims"]==[]
        assert client.get("/api/systems/"+other["id"]+"/technology-source-claims",headers=VIEWER).json()=={}
        res=client.get("/api/technology-inventory",params={"q":name,"conflicts_only":True},headers=VIEWER).json()
        assert res["count"]==1 and res["items"][0]["id"]==tech["id"]
        assert res["items"][0]["observed_version"]=="v1" and not res["items"][0]["version_mismatch"]
        assert res["items"][0]["source_claims"]==entry
        assert client.get("/api/technology-inventory",params={"q":"distinct-v2","conflicts_only":True},headers=VIEWER).json()["items"][0]["id"]==tech["id"]
        # Scorecard aggregates only registered technology IDs, not observation rows.
        quality=client.get("/api/cmdb/quality",headers=VIEWER)
        assert quality.status_code==200,quality.text
        quality=quality.json()
        row=next(row for row in quality["items"] if row["ci_id"]=="system:"+system["id"])
        other_row=next(row for row in quality["items"] if row["ci_id"]=="system:"+other["id"])
        assert row["technology_claims"]=={"registered":2,"observed":1,"conflicting":1}
        assert other_row["technology_claims"]=={"registered":0,"observed":0,"conflicting":0}
        assert not row["verified"]  # Conflicting observations don't verify the CI.
        assert quality["required_fields"]==sum(r["required_fields"] for r in quality["items"])
        assert quality["filled_required_fields"]==sum(r["filled_required_fields"] for r in quality["items"])
        assert quality["technology_claims"]["conflicting"]==sum(r["technology_claims"]["conflicting"] for r in quality["items"] if r["technology_claims"] is not None)
        assert all(r["technology_claims"] is None for r in quality["items"] if not r["ci_id"].startswith("system:"))
        assert "distinct-v2" not in str(row["technology_claims"])
        assert client.get("/api/cmdb/quality").status_code==401
        # Revoking a link changes eligibility, not the original claim or passport.
        assert client.delete("/api/monitoring/links/"+links[0]["id"],headers=ADMIN).status_code==204
        after=client.get(root+"/technology-source-claims",headers=VIEWER).json()[tech["id"]]
        assert not any(after[k] for k in ("version_disagreement","reachability_disagreement","passport_disagreement"))
        assert {c["observation_id"] for c in after["claims"]}=={p["id"] for p in reports}
        assert sum(not c["active"] for c in after["claims"])==2
        assert client.get("/api/technology-inventory",params={"q":name,"conflicts_only":True},headers=VIEWER).json()["count"]==0
        assert next(row for row in client.get(root+"/technologies",headers=VIEWER).json() if row["id"]==tech["id"])==tech
        assert {p["id"] for p in client.get(root+"/technology-observations",headers=VIEWER).json()}=={p["id"] for p in reports}

        updated=client.get("/api/cmdb/quality?stale_days=30",headers=VIEWER).json()
        updated_row=next(r for r in updated["items"] if r["ci_id"]==row["ci_id"])
        assert updated_row["technology_claims"]=={"registered":2,"observed":1,"conflicting":0}
        assert updated_row["verified"]==row["verified"]
        assert updated_row["filled_required_fields"]==row["filled_required_fields"]


def test_claim_coverage_counts_unique_ids_not_fields_and_keeps_unknown():
    s1,s2=uuid4(),uuid4()
    tech=[N(id=uuid4(),system_id=s1),N(id=uuid4(),system_id=s1),N(id=uuid4(),system_id=s2)]
    base={"claims":[],"version_disagreement":False,"reachability_disagreement":False,"passport_disagreement":False}
    claims={str(t.id):dict(base) for t in tech}
    claims[str(tech[0].id)]={**base,"claims":[{"active":True,"fresh":True},{"active":True,"fresh":True}],"version_disagreement":True,"reachability_disagreement":True,"passport_disagreement":True}
    claims[str(tech[1].id)]={**base,"claims":[{"active":True,"fresh":False},{"active":False,"fresh":True}]}
    assert system_claim_coverage(tech,claims)=={
        str(s1):{"registered":2,"observed":1,"conflicting":1},
        str(s2):{"registered":1,"observed":0,"conflicting":0}}
