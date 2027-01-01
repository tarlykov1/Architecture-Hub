import {expect,test} from '@playwright/test'
import {publicDemoResponse,publicDemoJourney} from '../src/publicDemo'

const id=publicDemoJourney.systemId
const ownComponents=(publicDemoResponse('/api/infra') as {id:string;system_id:string}[]).filter(c=>c.system_id===id).map(c=>c.id).sort()
const ownNetwork=(publicDemoResponse('/api/networks') as {id:string}[]).map(n=>n.id)
const ownProcess=[publicDemoJourney.processId]

for(const width of [1440,390])test('one failed business collection does not hide independent architecture facts at '+width,async({page})=>{
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 let failed=true
 const writes:string[]=[]
 await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:{role:'viewer',auth_kind:'named_user',permissions:{systems:'read',infrastructure:'read',flows:'read',networks:'read',business:'read',diagrams:'read'}}})
   if(route.request().method()!=='GET'){writes.push(path);return route.fulfill({status:403,json:{detail:'read only'}})}
   if(failed&&path==='/api/business/system-links')return route.fulfill({status:503,json:{detail:'QA business unavailable'}})
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/flows?map=business')
 await expect(page.getByRole('alert').filter({hasText:'QA business unavailable'})).toBeVisible()
 const map=page.getByRole('region',{name:'Главная карта архитектуры'})
 const node=map.locator('.react-flow__node[data-id="'+id+'"]')
 await expect(node).toHaveCount(1)
 const position=await node.evaluate(el=>(el as HTMLElement).style.transform)
 await map.getByText('Фильтры и слои',{exact:true}).click()
 const selector=map.getByRole('combobox',{name:'Архитектурный ракурс'})
 await selector.selectOption('application')
 await expect(node).toContainText('Компонентов: 2 · ВМ: 2')
 await selector.selectOption('network')
 await expect(node).toContainText('NIC: 1 · привязок: 1')
 await selector.selectOption('business')
 await expect(node).toContainText('Факты недоступны')
 expect(await node.evaluate(el=>(el as HTMLElement).style.transform)).toBe(position)
 await page.getByRole('textbox',{name:'Поиск на карте'}).fill('Демо: портал сотрудников')
 await page.getByRole('button',{name:'Открыть паспорт ИС из поиска: Демо: портал сотрудников',exact:true}).click()
 const panel=page.getByRole('region',{name:'Ракурсы одной ИС'})
 await expect(panel).toHaveAttribute('data-system-id',id)
 const picker=panel.getByRole('combobox',{name:'Архитектурный ракурс'})
 await expect(panel.getByRole('status')).toContainText('Не удалось загрузить факты выбранного ракурса')
 const facts=()=>panel.locator('[data-fact-id]').evaluateAll(els=>els.map(el=>el.getAttribute('data-fact-id')).sort())
 expect(await facts()).toEqual([])
 await picker.selectOption('application')
 await expect.poll(facts).toEqual(ownComponents)
 await picker.selectOption('network')
 await expect.poll(facts).toEqual(ownNetwork)
 await picker.selectOption('business')
 failed=false
 await panel.getByRole('button',{name:'Повторить загрузку фактов'}).click()
 await expect.poll(facts).toEqual(ownProcess)
 await expect(panel).toHaveAttribute('data-system-id',id)
 expect(writes).toEqual([])
})

const readGrants={systems:'read',infrastructure:'read',flows:'read',networks:'read',business:'read',diagrams:'read'}
const profile={role:'viewer',auth_kind:'named_user',id:'qa-reader',permissions:readGrants}

for(const [endpoint,failedView,independentView,expected] of [
 ['/api/infra','application','business','БП в реестре: 1'],
 ['/api/flows','data','application','Компонентов: 2 · ВМ: 2'],
 ['/api/networks','network','data','Потоков в реестре: 2'],
 ['/api/network-interfaces','network','application','Компонентов: 2 · ВМ: 2'],
 ['/api/business/processes','business','network','NIC: 1 · привязок: 1'],
] as const)test('fact collection failure is scoped to its dependency: '+endpoint,async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:profile})
   expect(route.request().method()).toBe('GET')
   if(path===endpoint)return route.fulfill({status:503,json:{detail:'QA failed '+endpoint}})
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/flows?map=business')
 await expect(page.getByRole('alert').filter({hasText:'QA failed '+endpoint})).toBeVisible()
 const map=page.getByRole('region',{name:'Главная карта архитектуры'})
 const node=map.locator('.react-flow__node[data-id="'+id+'"]')
 await map.getByText('Фильтры и слои',{exact:true}).click()
 const selector=map.getByRole('combobox',{name:'Архитектурный ракурс'})
 await selector.selectOption(failedView)
 await expect(node).toContainText('Факты недоступны')
 await selector.selectOption(independentView)
 await expect(node).toContainText(expected)
 await selector.selectOption('security')
 await expect(node).toContainText('ПДн: не выяснено')
})

test('unexpected access denial is not a successful empty collection',async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:profile})
   expect(route.request().method()).toBe('GET')
   if(path==='/api/business/system-links')return route.fulfill({status:403,json:{detail:'QA denied'}})
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/flows?map=business')
 const map=page.getByRole('region',{name:'Главная карта архитектуры'})
 await map.getByText('Фильтры и слои',{exact:true}).click()
 const selector=map.getByRole('combobox',{name:'Архитектурный ракурс'})
 const node=map.locator('.react-flow__node[data-id="'+id+'"]')
 await selector.selectOption('business')
 await expect(node).toContainText('Факты недоступны')
 await selector.selectOption('application')
 await expect(node).toContainText('Компонентов: 2 · ВМ: 2')
})

test('direct bookmark remains atomic on a failed business collection and restores the exact system query',async({page})=>{
 const viewId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
 await page.addInitScript(({viewId})=>{
   sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token')
   localStorage.setItem('architecture-hub:views:v2:account:qa-reader',JSON.stringify([{id:viewId,name:'QA saved view',config:{query:'Демо: портал сотрудников',kind:'all',verification:'all',layer:'systems',pd:'all',protection:'all'}}]))
 },{viewId})
 let failed=true
 await page.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:profile})
   expect(route.request().method()).toBe('GET')
   if(failed&&path==='/api/business/system-links')return route.fulfill({status:503,json:{detail:'QA bookmark unavailable'}})
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/systems?personalView='+viewId)
 const restore=page.getByRole('region',{name:'Восстановление личного вида'})
 await expect(restore).toContainText('Личный вид не удалось загрузить.')
 await expect(page.locator('.systemsTable')).toHaveCount(0)
 failed=false
 await restore.getByRole('button',{name:'Повторить загрузку'}).click()
 await expect(restore).toHaveCount(0)
 const rows=page.locator('.systemsTable tbody tr:has(button.entityName)')
 await expect(rows).toHaveCount(1)
 await expect(rows.getByRole('button',{name:'Демо: портал сотрудников',exact:true})).toBeVisible()
 await expect.poll(()=>new URL(page.url()).searchParams.get('personalView')).toBe(viewId)
})

test('late protected business response cannot replace demo facts after sign-out',async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 let finish!:()=>void,started!:()=>void
 const delay=new Promise<void>(resolve=>{finish=resolve})
 const waiting=new Promise<void>(resolve=>{started=resolve})
 await page.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/auth/mode')return route.fulfill({json:{open_access:false}})
   if(path==='/api/auth/me')return route.fulfill({json:profile})
   expect(route.request().method()).toBe('GET')
   if(path==='/api/business/processes')return route.fulfill({json:[{id:publicDemoJourney.processId,name:'QA protected late process',category_id:'90000000-0000-4000-8000-000000000003',description:''}]})
   if(path==='/api/business/system-links'){started();await delay}
   return route.fulfill({json:publicDemoResponse(path)})
 })
 await page.goto('/flows?map=business')
 await waiting
 await page.getByRole('button',{name:'Выйти',exact:true}).click()
 await expect(page.getByRole('button',{name:'Войти в рабочее пространство'})).toBeVisible()
 finish()
 const map=page.getByRole('region',{name:'Главная карта архитектуры'})
 await map.getByText('Фильтры и слои',{exact:true}).click()
 const selector=map.getByRole('combobox',{name:'Архитектурный ракурс'})
 await selector.selectOption('business')
 await expect(map.locator('.react-flow__node[data-id="'+id+'"]')).toContainText('БП в реестре: 1')
 await page.getByRole('textbox',{name:'Поиск на карте'}).fill('Демо: портал сотрудников')
 await page.getByRole('button',{name:'Открыть паспорт ИС из поиска: Демо: портал сотрудников',exact:true}).click()
 const panel=page.getByRole('region',{name:'Ракурсы одной ИС'})
 await expect(panel.getByRole('button',{name:/Демо: обновление профиля сотрудника/})).toBeVisible()
 await expect(panel).not.toContainText('QA protected late process')
})
