import {randomUUID} from 'node:crypto'
import {test,expect} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'
const api='http://127.0.0.1:8001/api'

for(const width of [1440,390])test('one IS exposes six exact fact perspectives without changing topology at '+width,async({page,request})=>{
 test.setTimeout(60_000)
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const stem='QA-Perspectives-'+randomUUID().slice(0,8)
 const create=async(path:string,data:Record<string,unknown>)=>{
   const res=await request.post(api+path,{data});expect(res.status(),await res.text()).toBe(201);return (await res.json()).id as string
 }
 const id=await create('/objects',{kind:'system',name:stem,attributes:{security_profile:{personal_data:'yes',pdn_level:'UZ2',verification:'unverified'}}})
 const neighbor=await create('/objects',{kind:'system',name:stem+' сосед'})
 const vm=await create('/infra',{kind:'vm',name:stem+' ВМ',system_id:id})
 const service=await create('/infra',{kind:'service',name:stem+' адаптер',system_id:id,parent_id:vm})
 const other=await create('/infra',{kind:'service',name:stem+' чужой сервис',system_id:neighbor})
 const net=await create('/networks',{kind:'vrf',name:stem+' VRF'})
 const vlan=await create('/networks',{kind:'vlan',name:stem+' VLAN',parent_id:net})
 const otherNet=await create('/networks',{kind:'vrf',name:stem+' чужая VRF'})
 await create('/network-interfaces',{item_id:vm,name:'eth0',vrf_id:net,vlan_id:vlan})
 await create('/network-interfaces',{item_id:other,name:'eth0',vrf_id:otherNet})
 const flow=await create('/flows',{name:stem+' обмен',source_id:service,target_id:other,protocol:'HTTPS',verification:'draft'})
 const cat=await create('/business/categories',{name:stem+' категория'})
 const proc=await create('/business/processes',{name:stem+' БП',category_id:cat})
 const otherProc=await create('/business/processes',{name:stem+' чужой БП',category_id:cat})
 await create('/business/system-links',{process_id:proc,system_id:id,role:'supporting'})
 await create('/business/system-links',{process_id:otherProc,system_id:neighbor,role:'supporting'})
 await create('/business/system-links',{process_id:proc,system_id:neighbor,role:'supporting'})
 const writes:string[]=[]
 page.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/api/')&&req.method()!=='GET')writes.push(req.method()+' '+req.url())})
 await page.goto('/flows?map=business')
 await page.getByRole('textbox',{name:'Поиск на карте'}).fill(stem)
 const map=page.getByRole('region',{name:'Главная карта архитектуры'})
 await map.getByText('Фильтры и слои',{exact:true}).click()
 const selector=map.getByRole('combobox',{name:'Архитектурный ракурс'})
 const node=page.locator('.react-flow__node[data-id="'+id+'"]')
 const neighborNode=page.locator('.react-flow__node[data-id="'+neighbor+'"]')
 await expect(node).toHaveCount(1)
 await expect(neighborNode).toHaveCount(1)
 await selector.selectOption('application')
 await expect(node).toContainText('Компонентов: 2 · ВМ: 1')
 const position=await node.evaluate(el=>(el as HTMLElement).style.transform)
 const otherPosition=await neighborNode.evaluate(el=>(el as HTMLElement).style.transform)
 const edges=()=>map.locator('.react-flow__edge').evaluateAll(els=>els.map(el=>el.getAttribute('data-id')).sort())
 await expect.poll(async()=> (await edges()).length).toBe(1)
 const originalEdges=await edges()
 for(const [view,label,otherLabel] of [
   ['business','БП в реестре: 1','БП в реестре: 2'],
   ['data','Потоков в реестре: 1','Потоков в реестре: 1'],
   ['network','NIC: 1 · привязок: 2','NIC: 1 · привязок: 1'],
   ['security','ПДн: да · УЗ-2','ПДн: не выяснено'],
   ['services','Компонентов-сервисов: 1','Компонентов-сервисов: 1'],
 ]){
   await selector.selectOption(view)
   await expect(node).toContainText(label)
   await expect(neighborNode).toContainText(otherLabel)
   expect(await node.evaluate(el=>(el as HTMLElement).style.transform)).toBe(position)
   expect(await neighborNode.evaluate(el=>(el as HTMLElement).style.transform)).toBe(otherPosition)
   await expect.poll(edges).toEqual(originalEdges)
 }
 await page.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+stem,exact:true}).click()
 const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
 const panel=passport.getByRole('region',{name:'Ракурсы одной ИС'})
 const select=panel.getByRole('combobox',{name:'Архитектурный ракурс'})
 await expect(passport.getByRole('heading',{name:stem,exact:true})).toBeVisible()
 await expect(panel).toHaveAttribute('data-system-id',id)
 const facts=()=>panel.locator('[data-fact-id]').evaluateAll(els=>els.map(el=>el.getAttribute('data-fact-id')).sort())
 await expect.poll(facts).toEqual([service])
 await expect(panel).toContainText('не равен бизнес- или ИТ-услуге')
 for(const [view,ids] of [['business',[proc]],['application',[vm,service]],['data',[flow]],['network',[net,vlan]]] as const){
   await select.selectOption(view)
   await expect.poll(facts).toEqual([...ids].sort())
   await expect(panel).toHaveAttribute('data-system-id',id)
 }
 await select.selectOption('security')
 await expect(panel).toContainText('УЗ-2')
 await expect(panel).toContainText('Требуют подтверждения')
 await expect(panel.locator('[data-fact-id]')).toHaveCount(0)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
 await select.selectOption('network')
 await panel.locator('[data-fact-id="'+vlan+'"]').click()
 await expect(page.getByRole('button',{name:stem+' VLAN',exact:true})).toHaveAttribute('aria-pressed','true')
 const network=page.getByRole('complementary',{name:'Карточка: '+stem+' VLAN'})
 await expect(network).toContainText(stem+' ВМ')
 await expect(network).not.toContainText(stem+' чужой сервис')
 // Each drilldown must keep the actual linked record, not another
 // entity with a shared name or membership in the same business area.
 const openPerspective=async(view:string)=>{
   await page.goto('/systems?passport='+id)
   await passport.getByRole('button',{name:'Ракурсы',exact:true}).click()
   await select.selectOption(view)
   await expect(panel).toHaveAttribute('data-system-id',id)
 }
 await openPerspective('business')
 await panel.locator('[data-fact-id="'+proc+'"]').click()
 await expect(page.getByRole('dialog',{name:'Паспорт бизнес-процесса'})).toContainText(stem+' БП')
 await openPerspective('application')
 await panel.locator('[data-fact-id="'+service+'"]').click()
 await expect(page.getByRole('dialog',{name:'Карточка компонента '+stem+' адаптер'})).toBeVisible()
 await openPerspective('data')
 await panel.locator('[data-fact-id="'+flow+'"]').click()
 await expect.poll(()=>new URL(page.url()).searchParams.get('card')).toBe(flow)
 const flowCard=page.getByRole('complementary',{name:'Карточка: '+stem+' обмен'})
 await expect(flowCard).toBeVisible()
 await expect(flowCard.getByRole('link',{name:'На карте'})).toHaveAttribute('href','/flows?flow='+flow)
 await expect(flowCard).toContainText(stem+' адаптер → '+stem+' чужой сервис')
 expect(writes).toEqual([])
 const res=await request.get(api+'/objects')
 expect((await res.json()).filter((r:{id:string})=>r.id===id)).toEqual([expect.objectContaining({id,name:stem})])
})

test('perspective options and selected facts respect the visible role grants',async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:{role:'viewer',auth_kind:'named_user',permissions:{systems:'read',business:'read',diagrams:'read'}}})
   if(route.request().method()!=='GET')return route.fulfill({status:403,json:{detail:'Read-only fixture'}})
   // Even if a legacy collection adapter supplies other demo records, the
   // perspective controls must not reveal technical facts outside grants.
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/flows?map=business')
 await page.getByText('Фильтры и слои',{exact:true}).click()
 const selector=page.getByRole('region',{name:'Главная карта архитектуры'}).getByRole('combobox',{name:'Архитектурный ракурс'})
 await expect(selector.locator('option[value="security"]')).toHaveCount(1)
 await expect.poll(()=>selector.locator('option').evaluateAll(els=>els.map(el=>(el as HTMLOptionElement).value))).toEqual(['overview','business','security'])
 const system=(publicDemoResponse('/api/objects') as {id:string;kind:string;name:string}[]).find(s=>s.kind==='system')!
 await page.goto('/systems?passport='+system.id)
 const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
 await passport.getByRole('button',{name:'Ракурсы',exact:true}).click()
 const panel=passport.getByRole('region',{name:'Ракурсы одной ИС'})
 await expect(panel).toHaveAttribute('data-system-id',system.id)
 const picker=panel.getByRole('combobox',{name:'Архитектурный ракурс'})
 await expect.poll(()=>picker.locator('option').evaluateAll(els=>els.map(el=>(el as HTMLOptionElement).value))).toEqual(['overview','business','security'])
 await picker.selectOption('security')
 await expect(panel.getByRole('region',{name:'ПДн и классы защиты'})).toBeVisible()
})

test('legacy non-system record retains its existing passport instead of an empty IS projection',async({page})=>{
 const legacy={id:randomUUID(),kind:'vm',name:'QA legacy object',description:'Исходная карточка старого реестра',status:'draft',attributes:{}}
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:{role:'viewer',auth_kind:'named_user'}})
   if(path==='/api/objects')return route.fulfill({json:[legacy,...publicDemoResponse(path) as object[]]})
   if(route.request().method()!=='GET')return route.fulfill({status:403,json:{detail:'Read-only fixture'}})
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/flows?map=business')
 const map=page.getByRole('region',{name:'Главная карта архитектуры'})
 await map.getByText('Фильтры и слои',{exact:true}).click()
 const selector=map.getByRole('combobox',{name:'Архитектурный ракурс'})
 await expect(selector.locator('option[value="security"]')).toHaveCount(1)
 await selector.selectOption('security')
 await page.getByRole('textbox',{name:'Поиск на карте'}).fill(legacy.name)
 await expect(map.locator('.react-flow__node[data-id="'+legacy.id+'"]')).toContainText('Тип требует проверки')
 await page.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+legacy.name,exact:true}).click()
 const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
 await expect(passport.getByRole('heading',{name:legacy.name,exact:true})).toBeVisible()
 await expect(passport.getByText(legacy.description,{exact:true})).toBeVisible()
 await expect(passport.getByRole('region',{name:'Ракурсы одной ИС'})).toHaveCount(0)
})
