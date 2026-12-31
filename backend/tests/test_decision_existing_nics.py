"""Existing NIC changes are proposals, with explicit scope, diff and reconciliation."""
from uuid import uuid4

from fastapi.testclient import TestClient
from app.access import ROLE_ACCESS
from app.main import app
from test_existing_decision_changes import ADMIN, created, infrastructure, put
from test_new_decision_business_links import advance, identities
from test_decision_proposed_architecture import planned, registries


def change(nic, action='update', **fields):
    return {'kind': 'nic', 'id': nic['id'], 'action': action, 'fields': fields}


def setup(client):
    anchor, remote, live, outside, flow, decision = infrastructure(client)
    zone = created(client, '/api/networks', {'name': 'QA zone '+uuid4().hex, 'kind': 'zone'})
    nic = created(client, '/api/network-interfaces', {'name': 'eth0', 'item_id': live['id'],
                  'ip_address': '192.0.2.1/24', 'zone_id': zone['id']})
    peer = created(client, '/api/network-interfaces', {'name': 'eth1', 'item_id': live['id'], 'zone_id': zone['id']})
    unrelated = created(client, '/api/network-interfaces', {'name': 'ext', 'item_id': outside['id']})
    return live, outside, flow, decision, zone, nic, peer, unrelated


def test_existing_nic_validation_scope_drift_and_no_registry_writes(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        live, outside, flow, decision, zone, nic, peer, unrelated = setup(client)
        uri = '/api/technical-decisions/'+decision['id']
        vlan = planned('new_segment', name='Planned VLAN '+uuid4().hex, kind='vlan')
        old = registries(client)
        assert {n['id'] for n in client.get(uri).json()['eligible_nics']} == {nic['id'], peer['id']}
        for invalid in [change(unrelated, name='not allowed'), change(nic, item_id=outside['id']),
                        change(nic, ip_address='not an address'), change(nic, zone_id=vlan['id']),
                        change(nic, vlan_id=zone['id']), change(nic, vlan_id=str(uuid4())),
                        change(nic, name=' '), change(nic, 'remove', name='bad'), change(nic, name='eth0')]:
            response = put(client, decision, [vlan, invalid])
            assert response.status_code == 422, response.text
        assert put(client, decision, [change(nic, name='ETH1')]).status_code == 409
        assert put(client, decision, [change(nic, name='eth2'), change(peer, name='ETH2')]).status_code == 422
        assert put(client, decision, [change(nic, name='eth2'), planned('new_nic', name='ETH2', item_id=live['id'], zone_id=zone['id'])]).status_code == 422
        assert client.get(uri).json()['revision'] == decision['revision']
        edit = change(nic, name='uplink', ip_address='2001:db8::1/64', zone_id='', vlan_id=vlan['id'])
        saved = put(client, decision, [vlan, {**edit, 'before': {'name':'forged'}, 'after': {'name':'forged'}}])
        assert saved.status_code == 200, saved.text
        row = saved.json(); staged = row['existing_changes'][1]
        assert staged['before']['name'] == 'eth0' and staged['before']['zone_id'] == zone['id']
        assert staged['after']['name'] == 'uplink' and staged['after']['vlan_id'] == vlan['id']
        assert staged['after']['item_id'] == live['id']
        assert staged['impacts'] == ['Поток (проверить связность): '+flow['name']]
        assert put(client,row,[edit]).status_code == 422
        legacy = client.put(uri,json={'title':row['title'],'expected_revision':row['revision']})
        assert legacy.status_code == 200 and legacy.json()['existing_changes'][1] == staged
        row = legacy.json()
        assert client.post(uri+'/comments',json={'body':'Review connectivity','anchor_kind':'nic','anchor_id':nic['id']}).status_code == 201
        actor = identities(client,monkeypatch)['architect']
        for layer in ('systems','networks','infrastructure'):
            with monkeypatch.context() as scoped:
                scoped.delitem(ROLE_ACCESS['architect'],layer)
                visible=client.get(uri,headers=actor).json()
                assert 'eligible_nics' not in visible and nic['id'] not in [c['id'] for c in visible['existing_changes']]
                assert not visible['comments']
                assert nic['id'] not in [ref['id'] for ref in client.get(uri+'/adr',headers=actor).json()['affected']]
                assert client.put(uri,headers=actor,json={'title':row['title'],'expected_revision':row['revision'],'existing_changes':[vlan]}).status_code==403
                assert client.post(uri+'/comments',headers=actor,json={'body':'Hidden','anchor_kind':'nic','anchor_id':nic['id']}).status_code==403
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS['architect'],'flows')
            visible=client.get(uri,headers=actor).json()
            assert visible['existing_changes'][1]['impacts']==[]
        assert registries(client)==old
        # Registry drift must prevent approval of the stale before-snapshot.
        changed=client.put('/api/network-interfaces/'+nic['id'],json={'name':'changed','item_id':live['id'],'zone_id':zone['id']})
        assert changed.status_code==200
        assert advance(client,'submit',row).status_code==409
        assert client.get(uri).json()['status']=='draft'


def test_existing_nic_update_remove_and_explicit_reconciliation(monkeypatch):
    with TestClient(app, headers=ADMIN) as client:
        live, outside, flow, decision, zone, nic, peer, unrelated = setup(client)
        vlan = planned('new_segment',name='Future VLAN '+uuid4().hex,kind='vlan')
        extra = planned('new_nic', name='eth3', item_id=live['id'], vlan_id=vlan['id'])
        actions=[vlan,change(nic, name='uplink',vlan_id=vlan['id'],zone_id=''),change(peer,'remove'),extra]
        old=registries(client)
        users=identities(client,monkeypatch); actor=users['architect']
        saved=put(client,decision,actions,required_services=['business_owner']); assert saved.status_code==200,saved.text
        submitted=advance(client,'submit',saved.json()); assert submitted.status_code==200,submitted.text
        approved=advance(client,'review',submitted.json(),users['business_owner'],verdict='approved'); assert approved.status_code==200,approved.text
        pub=advance(client,'publish',approved.json(),actor); assert pub.status_code==200,pub.text
        row=pub.json(); assert registries(client)==old
        network=created(client,'/api/networks',vlan['fields'])
        new_nic=created(client,'/api/network-interfaces',{'name':'eth3','item_id':live['id'],'vlan_id':network['id']})
        pairs=[{'kind':'new_segment','proposal_id':vlan['id'],'actual_id':network['id']},{'kind':'new_nic','proposal_id':extra['id'],'actual_id':new_nic['id']}]
        def preview(mappings):
            response=advance(client,'reconciliation',row,actor,mappings=mappings)
            assert response.status_code==200,response.text
            report=response.json(); return report,{c['id']:c for c in report['checks']}
        report,checks=preview([])
        assert checks[nic['id']]['result']=='unresolved_endpoint' and checks[peer['id']]['result']=='present'
        assert not report['implementation']['can_confirm']
        assert advance(client,'reconciliation',row,actor,mappings=[pairs[0],{**pairs[1],'actual_id':nic['id']}]).status_code==422
        # A wrong-owner canonical NIC must not expose the new owner's values or count as absent.
        assert client.put('/api/network-interfaces/'+peer['id'],json={'name':'elsewhere','item_id':outside['id']}).status_code==200
        assert client.put('/api/network-interfaces/'+nic['id'],json={'name':'hidden-value','item_id':outside['id'],'vlan_id':network['id']}).status_code==200
        report,checks=preview(pairs)
        assert checks[peer['id']]['result']=='present' and checks[nic['id']]['result']=='missing'
        assert all(f['actual'] is None for f in checks[nic['id']]['fields'])
        assert not report['implementation']['can_confirm']
        # Same canonical NIC, correct owner, but a different unchanged IP still fails the full target passport.
        payload={'name':'uplink','item_id':live['id'],'vlan_id':network['id'],'ip_address':'192.0.2.8/24'}
        assert client.put('/api/network-interfaces/'+nic['id'],json=payload).status_code==200
        assert client.delete('/api/network-interfaces/'+peer['id']).status_code==204
        report,checks=preview(pairs)
        assert checks[nic['id']]['result']=='differs' and checks[peer['id']]['result']=='absent'
        assert not report['implementation']['can_confirm']
        assert client.put('/api/network-interfaces/'+nic['id'],json={**payload,'ip_address':'192.0.2.1/24'}).status_code==200
        report,checks=preview(pairs)
        assert checks[nic['id']]['result']=='matches' and report['implementation']['can_confirm']
        fields={f['key']:f for f in checks[nic['id']]['fields']}
        assert fields['vlan_id']['planned']==network['id'] and fields['item_id']['actual']==live['id']
        with monkeypatch.context() as scoped:
            scoped.delitem(ROLE_ACCESS['architect'],'infrastructure')
            report,_=preview(pairs)
            assert not report['checks'] and not report['implementation']['can_confirm']
        before=registries(client)
        assert advance(client,'implementation-confirmation',row,actor,mappings=pairs).status_code==200
        assert registries(client)==before
        frozen=client.get('/api/technical-decisions/'+row['id']).json()
        assert next(c for c in frozen['existing_changes'] if c['id']==nic['id'])['after']['vlan_id']==vlan['id']


def test_component_removal_requires_all_interface_removals_and_blocks_new_dependency():
    with TestClient(app, headers=ADMIN) as client:
        live, outside, flow, decision, zone, nic, peer, unrelated=setup(client)
        removals=[{'kind':'vm','action':'remove','id':live['id'],'fields':{}},{'kind':'flow','action':'remove','id':flow['id'],'fields':{}}]
        assert put(client,decision,removals+[change(nic,'remove')]).status_code==422
        old=registries(client)
        saved=put(client,decision,removals+[change(nic,'remove'),change(peer,'remove')]); assert saved.status_code==200,saved.text
        assert registries(client)==old
        created(client,'/api/network-interfaces',{'name':'new-dependency','item_id':live['id']})
        assert advance(client,'submit',saved.json()).status_code==409
