import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'
const api='http://127.0.0.1:8001/api'
for(const width of [1440,390])test('AH-05-02: planned NIC uses typed project segments and persists at '+width,async({page,request})=>{
 const tag='QA-NIC-'+crypto.randomUUID().slice(0,8)
 const create=async(path:string,data:object)=>{
  const response=await request.post(api+path,{data});expect(response.status(),await response.text()).toBe(201)
  return response.json() as Promise<{id:string;name:string}>
 }
 const anchor=await create('/objects',{kind:'system',name:tag+' IS'})
 const decision=await create('/technical-decisions',{title:tag,system_id:anchor.id})
 const component=crypto.randomUUID(),segment=crypto.randomUUID(),zone=crypto.randomUUID()
 const uri=api+'/technical-decisions/'+decision.id
 const seeded=await request.put(uri,{data:{expected_revision:1,title:tag,proposed_vms:[{id:component,system_id:anchor.id,name:tag+' VM',kind:'vm',x:10,y:20}],existing_changes:[
  {id:segment,kind:'new_segment',action:'create',fields:{name:tag+' VLAN',kind:'vlan'}},
  {id:zone,kind:'new_segment',action:'create',fields:{name:tag+' zone',kind:'zone'}}
 ]}})
 expect(seeded.status(),await seeded.text()).toBe(200)
 const snapshot=async()=>await (await request.get(uri)).json()
 const before=await (await request.get(api+'/network-interfaces')).json() as {name:string}[]
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const open=async()=>{
  await page.goto('/decisions');await page.getByRole('button',{name:tag,exact:true}).click()
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  return {inspector,planner:inspector.getByRole('region',{name:'Изменения действующей архитектуры'})}
 }
 let {planner,inspector}=await open()
 await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('new_nic')
 await planner.getByRole('textbox',{name:'Новое значение: Название'}).fill(tag+' eth0')
 await planner.getByRole('combobox',{name:'Новое значение: Компонент'}).selectOption(component)
 const vlan=planner.getByRole('combobox',{name:'Новое значение: VLAN'})
 await expect(vlan.locator('option[value="'+zone+'"]')).toHaveCount(0)
 await vlan.selectOption(segment)
 await planner.getByRole('textbox',{name:'Новое значение: IP-адрес / префикс'}).fill('192.0.2.3/24')
 await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
 await expect.poll(async()=> (await snapshot()).existing_changes.length).toBe(3)
 const nic=(await snapshot()).existing_changes.find((x:{kind:string})=>x.kind==='new_nic')
 expect(nic.after).toMatchObject({name:tag+' eth0',item_id:component,vlan_id:segment,ip_address:'192.0.2.3/24'})
 expect(nic.before).toEqual({})
 ;({planner,inspector}=await open())
 const card=planner.locator('article').filter({hasText:tag+' eth0'})
 await expect(card).toContainText(tag+' VLAN')
 await expect(card).toContainText(tag+' VM')
 await card.getByText('Схема: было / планируется',{exact:true}).click()
 const visual=card.getByRole('region',{name:'Визуальное сравнение сети'})
 await expect(visual.getByRole('region',{name:'Было (снимок)'})).toContainText('Новый объект, исходного снимка нет')
 const planned=visual.getByRole('region',{name:'Планируется'})
 await expect(planned).toContainText(component)
 await expect(planned).toContainText(nic.id)
 await expect(planned).toContainText(segment)
 await expect(planned).toContainText('192.0.2.3/24')
 await expect(planned).not.toContainText('Привязка изменена')
 expect(await visual.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(2)
 await card.getByText('Схема: было / планируется',{exact:true}).click()
 const segmentCard=planner.locator('article').filter({hasText:'Проектный ID: '+segment})
 await segmentCard.getByText('Схема: было / планируется',{exact:true}).click()
 const segmentDiff=segmentCard.getByRole('region',{name:'Визуальное сравнение сети'})
 await expect(segmentDiff.getByRole('region',{name:'Было (снимок)'})).toContainText('Новый объект, исходного снимка нет')
 await expect(segmentDiff.getByRole('region',{name:'Планируется'})).toContainText(segment)
 await segmentCard.getByText('Схема: было / планируется',{exact:true}).click()
 const download=page.waitForEvent('download')
 await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
 const fs=await import('node:fs/promises')
 const md=await fs.readFile((await (await download).path())!,'utf8')
 expect(md).toContain(nic.id);expect(md).toContain(segment);expect(md).toContain('192.0.2.3/24')
 await card.getByRole('button',{name:'Изменить план'}).click()
 await expect(planner.getByRole('combobox',{name:'Новое значение: VLAN'})).toHaveValue(segment)
 await planner.getByRole('combobox',{name:'Новое значение: Зона'}).selectOption(zone)
 await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
 await expect.poll(async()=> (await snapshot()).existing_changes.find((x:{id:string})=>x.id===nic.id)?.after.zone_id).toBe(zone)
 const after=await (await request.get(api+'/network-interfaces')).json() as {name:string}[]
 expect(after.filter(x=>x.name.startsWith(tag))).toEqual(before.filter(x=>x.name.startsWith(tag)))
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})

for(const width of [1440,390])test('AH-05-02: NIC mapping only offers the mapped owner at '+width,async({page})=>{
 const id='qa-nic-'+width,uri='/api/technical-decisions/'+id,title='QA NIC mapping '+width,system='anchor'
 const row={id,title,system_id:system,status:'published',author:'user:qa',revision:4,updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],review_history:[],comments:[],base_changed:false,
  existing_changes:[{id:'p-nic',kind:'new_nic',action:'create',before:{},fields:{name:'eth0',item_id:'p-vm',vlan_id:'p-vlan'},after:{name:'eth0',item_id:'p-vm',vlan_id:'p-vlan'}}],
  proposed_vms:[{id:'p-vm',name:'Future VM',system_id:system,kind:'vm',x:0,y:0}],proposed_flows:[]}
 type M={kind:string;proposal_id:string;actual_id:string}
 const previews:M[][]=[]
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(path===uri+'/reconciliation'){
   const mappings:M[]=req.method()==='POST'?req.postDataJSON().mappings:[]
   if(req.method()==='POST')previews.push(mappings)
   const vm=mappings.find(m=>m.kind==='vm')?.actual_id||null,nic=mappings.find(m=>m.kind==='new_nic')?.actual_id||null
   const complete=vm==='actual-vm'&&nic==='actual-nic'
   return route.fulfill({json:{revision:4,checks:[],implementation:{can_confirm:complete,matches_now:complete,receipt:null},new_checks:[
    {kind:'vm',id:'p-vm',name:'Future VM',action:'create',actual_id:vm,result:vm?'matches':'unmapped',fields:[{key:'system_id',before:null,planned:system,actual:vm?system:null}]},
    {kind:'new_nic',id:'p-nic',name:'eth0',action:'create',actual_id:nic,result:complete?'matches':nic?'unresolved_endpoint':'unmapped',fields:[{key:'item_id',before:null,planned:vm||'p-vm',actual:nic?'actual-vm':null}]}
   ]}})
  }
  const registry:Record<string,unknown>={'/api/technical-decisions':[row],[uri]:row,'/api/objects':[{id:system,name:'Anchor',kind:'system',status:'active',attributes:{}}],
   '/api/infra':[{id:'actual-vm',name:'Future VM',system_id:system,kind:'vm'},{id:'other-vm',name:'Other VM',system_id:system,kind:'vm'}].map(i=>({...i,description:'',details:{}})),
   '/api/network-interfaces':[{id:'actual-nic',name:'eth0',item_id:'actual-vm'},{id:'wrong-nic',name:'eth0',item_id:'other-vm'}],
   '/api/flows':[],'/api/networks':[],'/api/auth/mode':{open_access:false},'/api/auth/me':{id:'qa',role:'architect',auth_kind:'named_user',permissions:{decisions:'write',systems:'read',networks:'read',infrastructure:'read'}}}
  return route.fulfill({json:registry[path]??publicDemoResponse(path)})
 })
 await page.goto('/decisions');await page.getByRole('button',{name:title,exact:true}).click()
 await page.getByRole('complementary',{name:'Карточка технического решения'}).getByRole('button',{name:'Изменения',exact:true}).click()
 const panel=page.getByRole('region',{name:'Сверка с реестром'})
 await panel.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
 const vm=panel.getByRole('combobox',{name:'Соответствие Future VM'}),nic=panel.getByRole('combobox',{name:'Соответствие eth0'})
 await expect(nic.locator('option')).toHaveCount(1)
 await vm.selectOption('actual-vm')
 await expect(nic.locator('option[value="actual-nic"]')).toHaveCount(1)
 await expect(nic.locator('option[value="wrong-nic"]')).toHaveCount(0)
 await nic.selectOption('actual-nic')
 await panel.getByRole('button',{name:'Обновить сверку'}).click()
 await expect(panel.getByRole('button',{name:'Подтвердить внедрение',exact:true})).toBeVisible()
 expect(previews.at(-1)).toEqual([{kind:'vm',proposal_id:'p-vm',actual_id:'actual-vm'},{kind:'new_nic',proposal_id:'p-nic',actual_id:'actual-nic'}])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
