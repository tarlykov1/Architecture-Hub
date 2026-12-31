import {expect,test} from '@playwright/test'
const api='http://127.0.0.1:8001/api'
for(const width of [1440,390])test('AH-05-02: place new components in project IS at '+width,async({page,request})=>{
 test.setTimeout(90000)
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const tag='QA-Placement-'+crypto.randomUUID().slice(0,8)
 const create=async(path:string,data:object)=>{
  const response=await request.post(api+path,{data});expect(response.status(),await response.text()).toBe(201)
  return response.json() as Promise<{id:string;name:string;revision:number}>
 }
 const anchor=await create('/objects',{kind:'system',name:tag+' anchor'})
 const existingHost=await create('/infra',{kind:'vm',name:tag+' existing VM',system_id:anchor.id})
 const decision=await create('/technical-decisions',{title:tag,system_id:anchor.id})
 const url=api+'/technical-decisions/'+decision.id
 const idA=crypto.randomUUID(),idB=crypto.randomUUID()
 const response=await request.put(url,{data:{title:tag,expected_revision:decision.revision,existing_changes:[
  {id:idA,kind:'new_system',action:'create',fields:{name:tag+' Future A'}},
  {id:idB,kind:'new_system',action:'create',fields:{name:tag+' Future B'}},
 ]}})
 expect(response.status(),await response.text()).toBe(200)
 type Item={id:string;name:string;system_id:string;parent_id?:string;kind:string}
 const read=async()=>await (await request.get(url)).json() as {revision:number;proposed_vms:Item[];proposed_flows:{id:string;source_id:string;target_id:string}[]}
 const scoped=async(path:string)=>(await (await request.get(api+path)).json() as Item[]).filter(x=>x.name.startsWith(tag))
 const before=await scoped('/objects'),infraBefore=await scoped('/infra')
 const open=async()=>{
  await page.goto('/decisions')
  await page.getByRole('button',{name:tag,exact:true}).click()
  await page.getByRole('button',{name:'Открыть схему'}).click()
 }
 const owner=()=>page.getByRole('combobox',{name:'Информационная система компонента',exact:true})
 const tools=page.getByRole('toolbar',{name:'Инструменты решения'})
 const add=page.getByRole('button',{name:'Добавить в черновик'})
 await open()
 await tools.getByRole('button',{name:'＋ ВМ'}).click()
 await expect(owner()).toHaveValue(anchor.id)
 await owner().selectOption(idA)
 await page.getByRole('textbox',{name:'Название ВМ'}).fill(tag+' Host A')
 await add.click()
 await expect.poll(async()=>(await read()).proposed_vms.length).toBe(1)
 const host=(await read()).proposed_vms[0]
 expect(host.system_id).toBe(idA)
 await expect(page.locator(`.decisionCanvas .react-flow__node[data-id="${host.id}"]`)).toContainText('Проектируемая ИС: '+tag+' Future A')
 await page.locator(`.decisionCanvas .react-flow__node[data-id="${host.id}"]`).click()
 await page.getByRole('button',{name:'Компонент',exact:true}).click()
 await expect(owner()).toHaveValue(idA)
 const placement=page.getByRole('combobox',{name:'Размещение',exact:true})
 await expect(placement).toHaveValue(host.id)
 await expect(placement.locator('option[value="'+existingHost.id+'"]')).toHaveCount(0)
 await page.getByRole('textbox',{name:'Название компонента'}).fill(tag+' App A')
 await add.click()
 await expect.poll(async()=>(await read()).proposed_vms.length).toBe(2)
 const app=(await read()).proposed_vms.find(x=>x.name===tag+' App A')!
 expect(app.system_id).toBe(idA);expect(app.parent_id).toBe(host.id)
 await tools.getByRole('button',{name:'＋ ВМ'}).click()
 await owner().selectOption(idB)
 await page.getByRole('textbox',{name:'Название ВМ'}).fill(tag+' Host B')
 await add.click()
 await expect.poll(async()=>(await read()).proposed_vms.length).toBe(3)
 const hostB=(await read()).proposed_vms.find(x=>x.name===tag+' Host B')!
 // Transfer the application explicitly; old parent must clear, another owner’s host never selectable.
 await page.locator(`.decisionCanvas .react-flow__node[data-id="${app.id}"]`).click()
 await expect(owner()).toHaveValue(idA)
 await expect(placement).toHaveValue(host.id)
 await owner().selectOption(idB)
 await expect(placement).toHaveValue('')
 await expect(placement.locator('option[value="'+host.id+'"]')).toHaveCount(0)
 await placement.selectOption(hostB.id)
 await page.getByRole('button',{name:'Сохранить свойства компонента'}).click()
 await expect.poll(async()=>(await read()).proposed_vms.find(x=>x.id===app.id)?.system_id).toBe(idB)
 expect((await read()).proposed_vms.find(x=>x.id===app.id)?.parent_id).toBe(hostB.id)
 await tools.getByRole('button',{name:'＋ Поток'}).click()
 await page.getByRole('textbox',{name:'Название потока'}).fill(tag+' exchange')
 await page.getByRole('combobox',{name:'Источник',exact:true}).selectOption(host.id)
 await page.getByRole('combobox',{name:'Получатель',exact:true}).selectOption(app.id)
 await expect(add).toBeEnabled()
 await add.click()
 await expect.poll(async()=>(await read()).proposed_flows.length).toBe(1)
 expect((await read()).proposed_flows[0]).toMatchObject({source_id:host.id,target_id:app.id})
 await open()
 await expect(page.locator(`.decisionCanvas .react-flow__node[data-id="${app.id}"]`)).toContainText('Проектируемая ИС: '+tag+' Future B')
 await page.getByRole('button',{name:'Изменения',exact:true}).click()
 const download=page.waitForEvent('download')
 await page.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
 const fs=await import('node:fs/promises')
 const md=await fs.readFile((await (await download).path())!,'utf8')
 expect(md).toContain(tag+' Future B (проектная, '+idB+')')
 expect(md).toContain(tag+' App A')
 expect(await scoped('/objects')).toEqual(before)
 expect(await scoped('/infra')).toEqual(infraBefore)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})

import {publicDemoResponse} from '../src/publicDemo'
for(const width of [1440,390])test('AH-05-02: mapping owner unlocks only matching component candidates at '+width,async({page})=>{
 const id='qa-owner-mapping-'+width,uri='/api/technical-decisions/'+id,title='QA owner mapping '+width
 const project='proposal-owner',pvm='proposal-component',anchor='anchor-actual',owner='actual-owner'
 const row={id,title,system_id:anchor,status:'published',author:'user:qa',revision:4,updated_at:'2026-12-01T10:00:00Z',
  description:'',required_services:[],approvals:[],review_history:[],comments:[],base_changed:false,
  existing_changes:[{id:project,kind:'new_system',action:'create',fields:{name:'Будущая ИС'},before:{},after:{name:'Будущая ИС'}},
   {id:'existing-flow',kind:'flow',action:'update',fields:{target_id:pvm},before:{name:'Действующий поток',target_id:'old-target'},after:{name:'Действующий поток',target_id:pvm}}],
  proposed_vms:[{id:pvm,name:'Будущая ВМ',system_id:project,kind:'vm',x:0,y:0}],proposed_flows:[]}
 type M={kind:string;proposal_id:string;actual_id:string}
 const previews:M[][]=[],confirmations:unknown[]=[]
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(path===uri+'/reconciliation'){
   const mappings:M[]=req.method()==='POST'?req.postDataJSON().mappings:[]
   if(req.method()==='POST')previews.push(mappings)
   const actualOwner=mappings.find(m=>m.kind==='new_system')?.actual_id||null
   const actualVm=mappings.find(m=>m.kind==='vm')?.actual_id||null
   const match=actualOwner===owner&&actualVm==='correct-vm'
   return route.fulfill({json:{revision:4,checks:[{kind:'flow',id:'existing-flow',name:'Действующий поток',action:'update',result:match?'matches':'unresolved_endpoint',fields:[{key:'target_id',before:'old-target',planned:match?'correct-vm':pvm,actual:'correct-vm'}]}],implementation:{can_confirm:match,matches_now:match,receipt:null},new_checks:[
    {kind:'new_system',id:project,name:'Будущая ИС',action:'create',actual_id:actualOwner,result:actualOwner?'matches':'unmapped',fields:[]},
    {kind:'vm',id:pvm,name:'Будущая ВМ',action:'create',actual_id:actualVm,result:match?'matches':'unmapped',
     fields:[{key:'system_id',before:null,planned:actualOwner||project,actual:actualVm?owner:null}]}
   ]}})
  }
  if(path===uri+'/implementation-confirmation'){
   confirmations.push(req.postDataJSON())
   return route.fulfill({json:{audit_id:'qa-audit',confirmed_at:'2026-12-01T10:00:00Z',confirmed_by:'QA-WORK'}})
  }
  const registry={
   '/api/technical-decisions':[row],[uri]:row,
   '/api/objects':[{id:anchor,name:'Anchor',kind:'system'},{id:owner,name:'Будущая ИС',kind:'system'},{id:'other-owner',name:'Other IS',kind:'system'}].map(x=>({...x,status:'active',attributes:{}})),
   '/api/infra':[{id:'anchor-vm',name:'Будущая ВМ',system_id:anchor,kind:'vm'},{id:'correct-vm',name:'Будущая ВМ',system_id:owner,kind:'vm'},{id:'wrong-vm',name:'Будущая ВМ',system_id:'other-owner',kind:'vm'}].map(x=>({...x,description:'',details:{}})),
   '/api/flows':[],'/api/networks':[],'/api/auth/mode':{open_access:false},
   '/api/auth/me':{id:'qa',role:'architect',auth_kind:'named_user',permissions:{decisions:'write',systems:'read',infrastructure:'read'}}
  } as Record<string,unknown>
  return route.fulfill({json:registry[path]??publicDemoResponse(path)})
 })
 await page.goto('/decisions')
 await page.getByRole('button',{name:title,exact:true}).click()
 await page.getByRole('complementary',{name:'Карточка технического решения'}).getByRole('button',{name:'Изменения',exact:true}).click()
 const panel=page.getByRole('region',{name:'Сверка с реестром'})
 await panel.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
 const rewire=panel.locator('article').filter({has:page.getByText('Действующий поток',{exact:true})})
 await expect(rewire).toContainText('Не сопоставлено размещение или конечная точка')
 await expect(rewire.getByRole('cell',{name:pvm,exact:true})).toBeVisible()
 const system=panel.getByRole('combobox',{name:'Соответствие Будущая ИС'})
 const component=panel.getByRole('combobox',{name:'Соответствие Будущая ВМ'})
 await expect(component.locator('option')).toHaveCount(1)
 await system.selectOption(owner)
 await panel.getByRole('button',{name:'Обновить сверку'}).click()
 await expect(component.locator('option[value="correct-vm"]')).toHaveCount(1)
 await expect(component.locator('option[value="anchor-vm"]')).toHaveCount(0)
 await expect(component.locator('option[value="wrong-vm"]')).toHaveCount(0)
 const confirm=panel.getByRole('button',{name:'Подтвердить внедрение',exact:true})
 await expect(confirm).toHaveCount(0)
 await component.selectOption('correct-vm')
 await panel.getByRole('button',{name:'Обновить сверку'}).click()
 await expect(rewire).toContainText('Совпадает с планом')
 await expect(rewire.getByRole('cell',{name:'correct-vm',exact:true})).toHaveCount(2)
 await expect(rewire.getByRole('cell',{name:pvm,exact:true})).toHaveCount(0)
 await confirm.click()
 await panel.getByRole('button',{name:'Записать подтверждение'}).click()
 await expect(panel.getByText('Подтвердил: QA-WORK.',{exact:false})).toBeVisible()
 expect(previews).toHaveLength(2)
 expect(confirmations).toEqual([{expected_revision:4,mappings:[
  {kind:'new_system',proposal_id:project,actual_id:owner},{kind:'vm',proposal_id:pvm,actual_id:'correct-vm'}
 ]}])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
