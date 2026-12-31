import {expect,test} from '@playwright/test'

const api='http://127.0.0.1:8001/api'
for(const width of [1440,390])test('AH-05-02: new IS and network proposal lifecycle at '+width,async({page,request})=>{
  test.setTimeout(90000)
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const tag='QA-Proposed-'+crypto.randomUUID().slice(0,8)
  const create=async(path:string,data:object)=>{
    const response=await request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return response.json() as Promise<{id:string;name:string}>
  }
  const system=await create('/objects',{kind:'system',name:tag+' anchor'})
  const decision=await create('/technical-decisions',{title:tag,system_id:system.id})
  const url=api+'/technical-decisions/'+decision.id
  type Change={id:string;kind:string;after:Record<string,string>;before:Record<string,string>}
  const read=async()=>await (await request.get(url)).json() as {revision:number;existing_changes:Change[];status:string}
  const scoped=async(path:string)=>{
    const response=await request.get(api+path)
    expect(response.ok()).toBeTruthy()
    return (await response.json() as Array<{id:string;name:string}>).filter(item=>item.name.startsWith(tag))
  }
  const before=await scoped('/objects'),segments=await scoped('/networks')
  const open=async()=>{
    await page.goto('/decisions')
    await page.getByRole('button',{name:tag,exact:true}).click()
    const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
    await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
    const planner=inspector.getByRole('region',{name:'Изменения действующей архитектуры'})
    await expect(planner).toBeVisible()
    return {inspector,planner}
  }
  let {inspector,planner}=await open()
  const kind=()=>planner.getByRole('combobox',{name:'Тип изменяемого объекта'})
  const name=()=>planner.getByRole('textbox',{name:'Новое значение: Название'})
  const save=()=>planner.getByRole('button',{name:'Сохранить в черновик'})
  await kind().selectOption('new_system')
  await name().fill(tag+' future IS')
  await planner.getByRole('textbox',{name:'Новое значение: Описание'}).fill('Future system only')
  await save().click()
  await expect.poll(async()=>(await read()).existing_changes.length).toBe(1)
  await expect(planner.getByRole('button',{name:'Сохранить в черновик'})).toHaveCount(0)
  const newSystem=(await read()).existing_changes[0]
  expect(newSystem.before).toEqual({})
  await kind().selectOption('new_segment')
  await name().fill(tag+' future VLAN')
  await planner.getByRole('combobox',{name:'Новое значение: Тип'}).selectOption('vlan')
  await save().click()
  await expect.poll(async()=>(await read()).existing_changes.length).toBe(2)
  await expect(save()).toHaveCount(0)
  const newSegment=(await read()).existing_changes[1]
  expect(newSegment.after).toMatchObject({name:tag+' future VLAN',kind:'vlan'})
  expect(newSegment.id).not.toBe(newSystem.id)
  await expect(planner).toContainText('Проектный ID: '+newSegment.id)
  await planner.locator('article').filter({hasText:tag+' future VLAN'}).getByRole('button',{name:'Изменить план'}).click()
  await planner.getByRole('textbox',{name:'Новое значение: Описание'}).fill('New description')
  await save().click()
  await expect.poll(async()=>(await read()).existing_changes.find(c=>c.id===newSegment.id)?.after.description).toBe('New description')
  await expect(save()).toHaveCount(0)
  // Reopen the stored document, not a transient React state.
  ;({inspector,planner}=await open())
  await expect(planner).toContainText(newSystem.id)
  await expect(planner).toContainText(newSegment.id)
  await expect(planner).toContainText('New description')
  const downloading=page.waitForEvent('download')
  await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const fs=await import('node:fs/promises')
  const markdown=await fs.readFile((await (await downloading).path())!,'utf8')
  expect(markdown).toContain('Проектируемая ИС · '+tag+' future IS')
  expect(markdown).toContain('Проектируемый сегмент · '+tag+' future VLAN')
  expect(markdown).toContain(newSystem.id)
  expect(markdown).toContain(newSegment.id)
  expect(markdown).toContain('vlan')
  expect(await scoped('/objects')).toEqual(before)
  expect(await scoped('/networks')).toEqual(segments)
  page.once('dialog',dialog=>dialog.accept())
  await planner.locator('article').filter({hasText:tag+' future VLAN'}).getByRole('button',{name:'Отменить план'}).click()
  await expect.poll(async()=>(await read()).existing_changes.map(c=>c.id)).toEqual([newSystem.id])
  await expect(planner).not.toContainText(newSegment.id)
  expect(await scoped('/objects')).toEqual(before)
  expect(await scoped('/networks')).toEqual(segments)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})

// The API mapping itself is exercised against real SQLite in Python tests.
// This fixture isolates the named-reviewer UI and verifies exact outbound IDs.
import {publicDemoResponse} from '../src/publicDemo'
for(const width of [1440,390])test('AH-05-02: new IS and network explicit mapping UI at '+width,async({page})=>{
  const id='qa-new-arch-'+width,systemId='anchor-'+width,title='QA-WORK-New architecture mapping '+width
  const uri='/api/technical-decisions/'+id
  const pSystem={kind:'new_system',id:'proposal-system',action:'create',fields:{name:'Будущая ИС'},before:{},after:{name:'Будущая ИС'},impacts:[]}
  const pSegment={kind:'new_segment',id:'proposal-network',action:'create',fields:{name:'Будущий VLAN',kind:'vlan'},before:{},after:{name:'Будущий VLAN',kind:'vlan'},impacts:[]}
  const row={id,title,system_id:systemId,status:'published',author:'user:qa',revision:4,
    updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],review_history:[],comments:[],
    proposed_vms:[],proposed_flows:[],base_changed:false,existing_changes:[pSystem,pSegment]}
  type Mapping={kind:string;proposal_id:string;actual_id:string}
  let recorded:Mapping[]|null=null
  const receipt={audit_id:'qa-audit',confirmed_at:'2026-12-01T10:00:00Z',confirmed_by:'QA-WORK Архитектор'}
  const submissions:unknown[]=[]
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname
    if(req.method()==='POST'&&path===uri+'/implementation-confirmation'){
      const payload=req.postDataJSON()
      submissions.push(payload);recorded=payload.mappings
      return route.fulfill({json:receipt})
    }
    if(path===uri+'/reconciliation'){
      const mapped:Mapping[]=req.method()==='POST'?req.postDataJSON().mappings:recorded||[]
      const system=mapped.find(m=>m.kind==='new_system')?.actual_id||null
      const segment=mapped.find(m=>m.kind==='new_segment')?.actual_id||null
      const matches=system==='actual-system'&&segment==='actual-vlan'
      return route.fulfill({json:{revision:4,checks:[],implementation:{can_confirm:matches&&!recorded,matches_now:matches,receipt:recorded?receipt:null},new_checks:[
        {kind:'new_system',id:pSystem.id,name:pSystem.after.name,action:'create',actual_id:system,result:system?'matches':'unmapped',fields:[{key:'name',before:null,planned:pSystem.after.name,actual:system?pSystem.after.name:null}]},
        {kind:'new_segment',id:pSegment.id,name:pSegment.after.name,action:'create',actual_id:segment,result:!segment?'unmapped':segment==='actual-vlan'?'matches':'differs',fields:[{key:'kind',before:null,planned:'vlan',actual:segment==='actual-vlan'?'vlan':segment?'vrf':null}]},
      ]}})
    }
    const data:Record<string,unknown>={'/api/technical-decisions':[row],[uri]:row,
      '/api/objects':[{id:systemId,name:'Anchor',kind:'system'},{id:'actual-system',name:pSystem.after.name,kind:'system'},{id:'not-system',name:'Not a system',kind:'service'}].map(x=>({...x,status:'active',attributes:{}})),
      '/api/networks':[{id:'actual-vlan',name:pSegment.after.name,kind:'vlan'},{id:'wrong-vrf',name:'Other segment',kind:'vrf'}],
      '/api/infra':[],'/api/flows':[],'/api/auth/mode':{open_access:false},
      '/api/auth/me':{id:'qa',role:'architect',auth_kind:'named_user',permissions:{decisions:'write',systems:'read',networks:'read'}}
    }
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  await page.getByRole('complementary',{name:'Карточка технического решения'}).getByRole('button',{name:'Изменения',exact:true}).click()
  const panel=page.getByRole('region',{name:'Сверка с реестром'})
  await panel.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
  const system=panel.getByRole('combobox',{name:'Соответствие Будущая ИС'}),network=panel.getByRole('combobox',{name:'Соответствие Будущий VLAN'})
  const confirm=panel.getByRole('button',{name:'Подтвердить внедрение',exact:true})
  await expect(system).toHaveValue('')
  await expect(system.locator('option[value="'+systemId+'"]')).toHaveCount(0)
  await expect(system.locator('option[value="not-system"]')).toHaveCount(0)
  await system.selectOption('actual-system');await network.selectOption('wrong-vrf')
  await panel.getByRole('button',{name:'Обновить сверку'}).click()
  await expect(panel.getByText('Отличается от плана',{exact:true})).toBeVisible()
  await expect(confirm).toHaveCount(0)
  await network.selectOption('actual-vlan')
  await panel.getByRole('button',{name:'Обновить сверку'}).click()
  await confirm.click()
  await panel.getByRole('button',{name:'Записать подтверждение'}).click()
  await expect(panel.getByText('Подтвердил: QA-WORK Архитектор.',{exact:false})).toBeVisible()
  expect(submissions).toEqual([{expected_revision:4,mappings:[
    {kind:'new_system',proposal_id:pSystem.id,actual_id:'actual-system'},
    {kind:'new_segment',proposal_id:pSegment.id,actual_id:'actual-vlan'}
  ]}])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
