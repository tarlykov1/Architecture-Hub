"""Network lifecycle plans remain separate from registered connectivity."""
from uuid import uuid4

from fastapi.testclient import TestClient
from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, created, infrastructure, put
from test_new_decision_business_links import advance, identities
from test_decision_proposed_architecture import planned, registries
from test_decision_existing_nics import change


def segment_action(segment, action='update', **fields):
    return {'kind':'segment','id':segment['id'],'action':action,'fields':fields}


def setup(client):
    anchor, remote, live, outside, flow, decision = infrastructure(client)
    zone = created(client,'/api/networks',{'name':'Lifecycle zone '+uuid4().hex,'kind':'zone','verification':'verified'})
    vlan = created(client,'/api/networks',{'name':'Lifecycle VLAN '+uuid4().hex,'kind':'vlan'})
    nic = created(client,'/api/network-interfaces',{'name':'eth0','item_id':live['id'],'zone_id':zone['id'],'vlan_id':vlan['id']})
    return anchor,live,outside,flow,decision,zone,vlan,nic


def test_segment_rename_shared_scope_and_declared_paths(monkeypatch):
    with TestClient(app,headers=ADMIN) as client:
        anchor,live,outside,flow,decision,zone,vlan,nic=setup(client)
        uri='/api/technical-decisions/'+decision['id']
        def options(): return {s['id']:s for s in client.get(uri).json()['eligible_segments']}
        assert options()[zone['id']]['can_rename'] and options()[zone['id']]['can_remove']
        for fields,code in [({'name':vlan['name']},409),({'name':'blank\nname'},422),({'kind':'vrf'},422),({'name':' '},422),({'verification':'draft'},422)]:
            response=put(client,decision,[segment_action(zone,**fields)])
            assert response.status_code==code,response.text
        name='Future zone '+uuid4().hex
        assert put(client,decision,[segment_action(zone,name=name),planned('new_segment',name=name,kind='zone')]).status_code==422
        baseline=registries(client)
        rename=segment_action(zone,name=name,description='Proposed description')
        saved=put(client,decision,[rename]);assert saved.status_code==200,saved.text
        row=saved.json();assert row['existing_changes'][0]['after']['kind']=='zone'
        assert registries(client)==baseline
        actor=identities(client,monkeypatch)['architect']
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS['architect'],'flows')
            visible=client.get(uri,headers=actor).json()
            assert not visible['can_plan_segment_lifecycle']
            assert not any(x['can_rename'] or x['can_remove'] for x in visible['eligible_segments'])
            assert client.put(uri,headers=actor,json={'title':row['title'],'expected_revision':row['revision'],'existing_changes':[]}).status_code==403
        # An external NIC appearing after staging makes the old exclusive plan stale.
        shared=created(client,'/api/network-interfaces',{'name':'external consumer','item_id':outside['id'],'zone_id':zone['id']})
        assert not options()[zone['id']]['can_rename'] and not options()[zone['id']]['can_remove']
        assert advance(client,'submit',row).status_code==409
        assert client.get(uri).json()['status']=='draft'
        assert put(client,row,[rename]).status_code==422
        # Shared description-only editing is retained as a narrower legacy capability.
        same=put(client,row,[segment_action(zone,description='Safe description')]);assert same.status_code==200,same.text
        assert client.delete('/api/network-interfaces/'+shared['id']).status_code==204
        row=same.json()
        # Cross-system declared path is not a proven exclusive local segment.
        assert client.put('/api/flows/'+flow['id']+'/network-path',json=[{'segment_id':zone['id'],'position':0}]).status_code==200
        assert not options()[zone['id']]['can_rename']
        assert put(client,row,[rename]).status_code==422
        assert client.put('/api/flows/'+flow['id']+'/network-path',json=[]).status_code==200
        peer=created(client,'/api/infra',{'name':'local target','kind':'vm','system_id':anchor['id']})
        internal=created(client,'/api/flows',{'name':'local path','source_id':live['id'],'target_id':peer['id']})
        assert client.put('/api/flows/'+internal['id']+'/network-path',json=[{'segment_id':zone['id'],'position':0}]).status_code==200
        assert options()[zone['id']]['can_rename'] and not options()[zone['id']]['can_remove']
        assert put(client,row,[segment_action(zone,'remove'),change(nic,zone_id='')]).status_code==422
        # A local path still allows renaming by canonical ID, not path inference.
        assert put(client,row,[rename]).status_code==200


def test_segment_removal_requires_explicit_detach_and_rejects_references():
    with TestClient(app,headers=ADMIN) as client:
        anchor,live,outside,flow,decision,zone,vlan,nic=setup(client)
        peer=created(client,'/api/network-interfaces',{'name':'eth1','item_id':live['id'],'vlan_id':vlan['id']})
        retiring=segment_action(vlan,'remove')
        new_segment=planned('new_segment',name='Future VLAN '+uuid4().hex,kind='vlan')
        reroute=change(nic,vlan_id=new_segment['id'])
        remove_peer=change(peer,'remove')
        baseline=registries(client)
        assert put(client,decision,[retiring]).status_code==422
        assert put(client,decision,[retiring,new_segment,reroute]).status_code==422
        new_nic=planned('new_nic',name='eth2',item_id=live['id'],vlan_id=vlan['id'])
        assert put(client,decision,[retiring,new_segment,reroute,remove_peer,new_nic]).status_code==422
        saved=put(client,decision,[retiring,new_segment,reroute,remove_peer]);assert saved.status_code==200,saved.text
        row=saved.json();assert row['existing_changes'][0]['after'] is None
        assert registries(client)==baseline
        assert put(client,row,[retiring,new_segment,remove_peer]).status_code==422
        created(client,'/api/network-interfaces',{'name':'late consumer','item_id':live['id'],'vlan_id':vlan['id']})
        assert advance(client,'submit',row).status_code==409
        assert client.get('/api/technical-decisions/'+row['id']).json()['status']=='draft'


def test_published_segment_lifecycle_reconciliation_full_passport_and_removal(monkeypatch):
    with TestClient(app,headers=ADMIN) as client:
        anchor,live,outside,flow,decision,zone,vlan,nic=setup(client)
        name='Future zone '+uuid4().hex
        changes=[segment_action(zone,name=name),segment_action(vlan,'remove'),change(nic,vlan_id='')]
        baseline=registries(client)
        users=identities(client,monkeypatch);actor=users['architect']
        saved=put(client,decision,changes,required_services=['business_owner']);assert saved.status_code==200,saved.text
        submitted=advance(client,'submit',saved.json());assert submitted.status_code==200,submitted.text
        approved=advance(client,'review',submitted.json(),users['business_owner'],verdict='approved');assert approved.status_code==200,approved.text
        published=advance(client,'publish',approved.json(),actor);assert published.status_code==200,published.text
        row=published.json();assert registries(client)==baseline
        def preview():
            r=advance(client,'reconciliation',row,actor,mappings=[]);assert r.status_code==200,r.text
            report=r.json();return report,{c['id']:c for c in report['checks']}
        report,checks=preview();assert checks[zone['id']]['result']=='unchanged' and checks[vlan['id']]['result']=='present'
        assert not report['implementation']['can_confirm']
        assert client.delete('/api/networks/'+vlan['id']).status_code==409
        assert client.put('/api/networks/'+zone['id'],json={**zone,'name':name,'verification':'draft'}).status_code==200
        assert client.put('/api/network-interfaces/'+nic['id'],json={**nic,'vlan_id':None}).status_code==200
        assert client.delete('/api/networks/'+vlan['id']).status_code==204
        report,checks=preview();assert checks[zone['id']]['result']=='differs' and checks[vlan['id']]['result']=='absent'
        assert not report['implementation']['can_confirm']
        assert client.put('/api/networks/'+zone['id'],json={**zone,'name':name}).status_code==200
        report,checks=preview();assert checks[zone['id']]['result']=='matches' and report['implementation']['can_confirm']
        assert {f['key'] for f in checks[zone['id']]['fields']}=={'name','kind','description','verification'}
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS['architect'],'flows')
            report,checks=preview();assert zone['id'] not in checks and vlan['id'] not in checks
            assert not report['implementation']['can_confirm']
        after=registries(client)
        assert advance(client,'implementation-confirmation',row,actor,mappings=[]).status_code==200
        assert registries(client)==after
