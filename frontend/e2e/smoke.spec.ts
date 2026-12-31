import {openWorkspace} from './workspaceNavigation'
import { expect, test, type Page } from '@playwright/test'

// Existing editor smoke tests exercise the authenticated API against the CI backend.
// Public anonymous mode is tested separately below.
test.beforeEach(async({page},info)=>{
 if(info.title.includes('access dialog')||info.title.includes('anonymous demo'))return
 await page.addInitScript(()=>{
  sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token')
 })
})


async function navigateTo(page: Page, section: 'Реестр сетей'|'Инциденты'|'Топология сетей') {
  const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
  await nav.getByRole('button',{name:section==='Инциденты'?section:'Сети',exact:true}).click()
  if(section==='Топология сетей')await page.getByRole('navigation',{name:'Представления сетей'}).getByRole('button',{name:'Топология'}).click()
}



async function openSystemInRegistry(page: Page, name: string) {
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  const row=page.locator('.systemsTable tbody tr').filter({has:page.getByRole('button',{name,exact:true})})
  await row.getByRole('button',{name,exact:true}).click()
}

async function openSystemComponents(page: Page, name: string) {
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  const row=page.locator('.systemsTable tbody tr').filter({has:page.getByRole('button',{name,exact:true})})
  await row.getByRole('button',{name:'Компоненты'}).click()
}

test('Wiki.js entry remains discoverable without configured connector',async({page})=>{
  await page.goto('/')
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'База знаний',exact:true}).click()
  const knowledge=page.getByRole('region',{name:'База знаний Wiki.js'})
  await expect(knowledge).toBeVisible()
  await expect(knowledge.getByRole('heading',{name:'База знаний'})).toBeVisible()
  await expect(knowledge.getByRole('status')).toBeVisible()
  await expect(knowledge.getByRole('searchbox',{name:'Поиск системы'})).toBeVisible()
})

test('workspace navigation is integrated into the single global header',async({page})=>{
  await page.goto('/')
  const header=page.getByRole('banner',{name:'Главная панель Architecture Hub'})
  const navigation=header.getByRole('navigation',{name:'Разделы архитектуры'})
  await expect(navigation).toBeVisible()
  await expect(page.locator('main.main nav.layerTabs')).toHaveCount(0)
  await expect(header.getByRole('button',{name:'Потоки и связи',exact:true})).toBeVisible()
  await navigation.getByRole('button',{name:'Системы',exact:true}).click()
  await expect(navigation.getByRole('button',{name:'Системы',exact:true})).toHaveClass(/current/)
  await openWorkspace(page,'Компоненты')
  await expect(navigation.getByRole('button',{name:'Системы',exact:true})).toHaveClass(/current/)
  await navigation.getByRole('button',{name:'Сети',exact:true}).click()
  await expect(page.getByRole('navigation',{name:'Представления сетей'}).getByRole('button',{name:'Реестр'})).toHaveAttribute('aria-pressed','true')
})

test('system creation is available directly from its section',async({page})=>{
  await page.goto('/')
  await expect(page.getByRole('button',{name:'+ Добавить объект'})).toHaveCount(0)
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  await page.getByRole('button',{name:'Создать ИС',exact:true}).click()
  const editor=page.getByRole('dialog',{name:'Создать объект архитектуры'})
  await expect(editor).toBeVisible()
  const name='E2E new system '+Date.now()
  await editor.getByRole('textbox',{name:'Название'}).fill(name)
  await editor.getByRole('button',{name:'+ Добавить'}).click()
  await expect(editor).toBeHidden()
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  await expect(page.locator('.systemsTable').getByRole('button',{name,exact:true})).toBeVisible()
})

test('compact navigation exposes secondary tools without duplicate catalog',async({page})=>{
  await page.goto('/')
  await expect(page.locator('aside.sidebar')).toHaveCount(0)
  await expect(page.locator('.homeMapGraph')).toBeVisible()
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  await expect(page.locator('.systemsTable')).toBeVisible()
  await navigateTo(page,'Реестр сетей')
  await expect(page.getByRole('textbox',{name:'Поиск сети'})).toBeVisible()
  await navigateTo(page,'Топология сетей')
  await expect(page.getByRole('button',{name:'Редактировать топологию'})).toBeVisible()
})

test('catalog loads and saved workspace views survive reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Потоки и связи'})).toBeVisible()
  await page.getByRole('button', { name: 'Системы', exact: true }).click()
  const filter = page.getByRole('textbox', { name: 'Фильтр по названию' })
  await filter.fill('ci-nonexistent-system')
  await page.getByRole('button',{name:/Сохранённые виды/}).click()
  page.once('dialog', dialog => dialog.accept('CI: пустой результат'))
  await page.getByRole('button', { name: 'Сохранить вид' }).click()
  await expect(page.getByRole('combobox', { name: 'Сохранённое представление' })).toHaveValue(/.+/)
  await page.reload()
  await page.getByRole('button', { name: 'Системы', exact: true }).click()
  await page.getByRole('button',{name:/Сохранённые виды/}).click()
  await page.getByRole('combobox', { name: 'Сохранённое представление' }).selectOption({ label: 'CI: пустой результат' })
  await expect(page.getByRole('textbox', { name: 'Фильтр по названию' })).toHaveValue('ci-nonexistent-system')
  await page.getByRole('button', { name: 'Сбросить' }).click()
  await expect(page.getByRole('textbox', { name: 'Фильтр по названию' })).toHaveValue('')
})

test('network registry and incidents navigation do not crash', async ({ page }) => {
  await page.goto('/')
  await navigateTo(page,'Реестр сетей')
  await expect(page.getByRole('heading', { name: 'Сети' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Поиск сети' })).toBeVisible()
  await navigateTo(page,'Инциденты')
  await expect(page.getByRole('heading', { name: 'Инциденты' })).toBeVisible()
})

test('team view is saved through API and reused after reload', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Системы', exact: true }).click()
  await page.getByRole('textbox', { name: 'Фильтр по названию' }).fill('e2e-team-filter')
  await page.getByRole('button',{name:/Сохранённые виды/}).click()
  page.once('dialog', dialog => dialog.accept('E2E team workspace'))
  await page.getByRole('button', { name: 'Сохранить для команды' }).click()
  await expect(page.getByRole('combobox', { name: 'Командное представление' })).toHaveValue(/.+/)
  await page.reload()
  await page.getByRole('button', { name: 'Системы', exact: true }).click()
  await page.getByRole('button',{name:/Сохранённые виды/}).click()
  await page.getByRole('combobox', { name: 'Командное представление' }).selectOption({ label: 'E2E team workspace' })
  await expect(page.getByRole('textbox', { name: 'Фильтр по названию' })).toHaveValue('e2e-team-filter')
  await page.getByRole('button', { name: 'Удалить общий вид' }).click()
  await expect(page.getByRole('combobox', { name: 'Командное представление' })).toHaveValue('')
})

test('create network and incident from visible forms', async ({ page }) => {
  await page.goto('/')
  await navigateTo(page,'Реестр сетей')
  await page.getByRole('button', { name: 'Создать сеть' }).click()
  const networkDialog=page.getByRole('dialog', { name: 'Редактор сети' })
  await expect(networkDialog).toBeVisible()
  await networkDialog.getByRole('textbox', { name: 'Название' }).fill('CI-NETWORK-E2E')
  await networkDialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(networkDialog).toBeHidden()
  await expect(page.getByRole('cell', { name: 'CI-NETWORK-E2E' })).toBeVisible()
  await navigateTo(page,'Инциденты')
  await page.getByRole('button', { name: 'Создать инцидент' }).click()
  const incident=page.locator('.incidentDetail')
  await incident.getByRole('textbox', { name: 'Название' }).fill('CI incident browser test')
  await incident.getByRole('button', { name: 'Сохранить инцидент' }).click()
  await expect(incident.getByRole('heading', { name: 'CI incident browser test' })).toBeVisible()
})

test('selected system downloads a KIS Excel file', async ({ page }) => {
  const name='CI KIS export '+Date.now()
  const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system',description:'Workbook export test'}})
  expect(created.status()).toBe(201)
  await page.goto('/')
  await openSystemInRegistry(page,name)
  await page.locator('.globalCommands details.layerActions summary').click()
  const exportButton=page.getByRole('button',{name:'Экспорт КИС в Excel'})
  await expect(exportButton).toBeEnabled()
  const [download]=await Promise.all([page.waitForEvent('download'),exportButton.click()])
  expect(download.suggestedFilename()).toMatch(/^KIS_[a-z0-9]+\.xlsx$/)
  const path=await download.path()
  expect(path).toBeTruthy()
})

test('component card shows passport, interfaces and flows tabs', async ({ page }) => {
  const name='UX-TEST Component System '+Date.now()
  const componentName=name+' VM'
  const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(created.status()).toBe(201)
  const systemId=(await created.json()).id
  const vm=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systemId,name:componentName,kind:'vm',description:'Test node'}})
  expect(vm.status()).toBe(201)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(systemId)
  await page.getByRole('textbox',{name:'Фильтр по названию'}).fill(componentName)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Карточки',exact:true}).click()
  await page.getByRole('button',{name:'Карточка компонента'}).click()
  const dialog=page.getByRole('dialog',{name:'Карточка компонента '+componentName})
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Test node')).toBeVisible()
  await dialog.getByRole('tab',{name:'Сети'}).click()
  await expect(dialog.getByText('Интерфейсы пока не описаны.')).toBeVisible()
  await dialog.getByRole('tab',{name:'Потоки'}).click()
  await expect(dialog.getByText(/Описанных потоков нет/)).toBeVisible()
  await dialog.getByRole('button',{name:/Закрыть/}).click()
  await expect(dialog).toBeHidden()
})

test('inspector avoids duplicate architecture action when selected architecture is already open', async ({ page }) => {
  const title='E2E-architecture-context-'+Date.now()
  const result=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name:title,kind:'system'}})
  expect(result.status()).toBe(201)
  await page.goto('/')
  await openSystemComponents(page,title)
  const panel=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('combobox',{name:'Система компонентов'})).toBeVisible()
  await expect(page.getByRole('button',{name:'Открыть архитектуру →'})).toHaveCount(0)
})

test('right inspector opens on demand and can be closed to free diagram space', async ({page})=>{
  const name='E2E drawer '+Date.now()
  const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(created.status()).toBe(201)
  await page.goto('/')
  const panel=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(panel).toHaveCount(0)
  await openSystemInRegistry(page,name)
  await expect(panel).toBeVisible()
  await panel.getByRole('button',{name:'Закрыть правую панель'}).click()
  await expect(panel).toHaveCount(0)
})

test('infrastructure graph permits connecting components',async({page})=>{
 const systemName='link-test-'+Date.now()
 const resp=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name:systemName,kind:'system'}})
 expect(resp.ok()).toBeTruthy()
 const id=(await resp.json()).id
 for(const name of ['source-node','target-node'])expect((await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name,kind:'service'}})).ok()).toBeTruthy()
 await page.goto('/')
 await openSystemComponents(page,systemName)
 await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(id)
 await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
 const handles=page.locator('.miniArchitecture .react-flow__handle')
 // Two VM cards now expose eight source plus eight target ports each.
 await expect(handles).toHaveCount(32)
 await expect(page.locator('.miniArchitecture .flowPortSource')).toHaveCount(16)
 await expect(page.locator('.miniArchitecture .flowPortTarget')).toHaveCount(16)
})

test('single component diagram stays compact after auto-fit',async({page})=>{
  const name='Compact component '+Date.now()
  const res=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(res.status()).toBe(201)
  const id=(await res.json()).id
  const vm=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name:'Only VM',kind:'vm'}})
  expect(vm.status()).toBe(201)
  await page.goto('/')
  await openSystemComponents(page,name)
  const graph=page.locator('.miniArchitecture')
  await expect(graph.locator('.react-flow__node')).toHaveCount(1)
  await expect.poll(async()=>graph.locator('.react-flow__viewport').evaluate(el=>{
    const transform=(el as HTMLElement).style.transform
    const scale=Number(transform.match(/scale\(([^)]+)\)/)?.[1]||0)
    return scale>0&&scale<=0.851
  })).toBe(true)
})

test('component whiteboard packs unlinked nodes and saves dragged placement',async({page})=>{
  const name='Whiteboard '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const id=(await system.json()).id
  for(let i=0;i<9;i++){
    const result=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name:'Whiteboard VM '+i,kind:'vm'}})
    expect(result.status()).toBe(201)
  }
  await page.goto('/')
  await openSystemComponents(page,name)
  const graph=page.locator('.miniArchitecture')
  await expect(graph.locator('.react-flow__node')).toHaveCount(9)
  const rows=await graph.locator('.react-flow__node').evaluateAll(nodes=>new Set(nodes.map(n=>Math.round(n.getBoundingClientRect().top/10))).size)
  expect(rows).toBeGreaterThan(1)
  // Reproduce the readiness gap: visible nodes and toolbar do not mean
  // editing is enabled while the canonical layout is still loading.
  let release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/board/layout/'+id,async route=>{
    if(route.request().method()==='GET')await held
    await route.continue()
  })
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const editorGraph=board.locator('.boardCanvas')
  try{
    await page.getByRole('button',{name:'Редактировать схему'}).click()
    await expect(board.getByRole('toolbar',{name:'Инструменты архитектуры'})).toBeVisible()
    await expect(editorGraph.locator('.react-flow__node')).toHaveCount(9)
    await expect(board).toHaveAttribute('aria-busy','true')
    await expect(editorGraph.locator('.react-flow__node.draggable')).toHaveCount(0)
  }finally{release()}
  // The actual camera-fit contract, not an arbitrary sleep or just a DOM count.
  await expect(board).toHaveAttribute('aria-busy','false')
  const first=editorGraph.locator('.react-flow__node-boardComponent').first()
  const nodeId=await first.getAttribute('data-id')
  expect(nodeId).toBeTruthy()
  const node=editorGraph.locator('.react-flow__node-boardComponent[data-id="'+nodeId+'"]')
  await expect(node).toHaveClass(/draggable/)
  await expect(node).toBeVisible()
  const modelPosition=()=>node.evaluate(el=>{const m=new DOMMatrix((el as HTMLElement).style.transform);return {x:m.m41,y:m.m42}})
  const before=await modelPosition()
  const rect=await node.boundingBox()
  expect(rect).not.toBeNull()
  const point={x:rect!.x+rect!.width/2,y:rect!.y+rect!.height/2}
  await page.mouse.move(point.x,point.y)
  await expect.poll(()=>page.evaluate(({x,y,nodeId})=>document.elementFromPoint(x,y)?.closest('.react-flow__node')?.getAttribute('data-id')===nodeId,{...point,nodeId})).toBe(true)
  await page.mouse.down()
  await page.mouse.move(point.x+105,point.y+50,{steps:8})
  await page.mouse.up()
  await expect.poll(async()=>{const p=await modelPosition();return Math.hypot(p.x-before.x,p.y-before.y)}).toBeGreaterThan(30)
  const moved=await modelPosition()
  const storedPoint=()=>page.evaluate(({systemId,componentId})=>JSON.parse(localStorage.getItem('architecture-hub-component-canvas-v1')||'{}')[systemId]?.[componentId],{systemId:id,componentId:nodeId!})
  // CSS transform serialization rounds fractional model coordinates. Compare
  // geometry within 0.01 model units, but require exact storage after reload.
  await expect.poll(async()=>{const p=await storedPoint();return p?Math.hypot(p.x-moved.x,p.y-moved.y):Infinity}).toBeLessThan(0.01)
  const persisted=await storedPoint()
  await page.reload()
  await openSystemComponents(page,name)
  await expect.poll(storedPoint).toEqual(persisted)
  const reopened=graph.locator('.react-flow__node[data-id="'+nodeId+'"]')
  await expect(reopened).toBeVisible()
  await expect.poll(async()=>{const p=await reopened.evaluate(el=>{const m=new DOMMatrix((el as HTMLElement).style.transform);return {x:m.m41,y:m.m42}});return Math.hypot(p.x-persisted.x,p.y-persisted.y)}).toBeLessThan(0.01)
})

test('component diagram stages a technical flow without silently creating an API record',async({page})=>{
  const name='Connection diagram '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const id=(await system.json()).id
  const ids:string[]=[]
  for(const componentName of ['Connector source','Connector target']){
    const result=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name:componentName,kind:'service'}})
    expect(result.status()).toBe(201)
    ids.push((await result.json()).id)
  }
  await page.goto('/')
  await openSystemComponents(page,name)
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await editor.getByRole('button',{name:'→ Поток'}).click()
  const fields=editor.locator('.boardToolFields').first()
  await fields.getByLabel('Откуда').selectOption(ids[0])
  await fields.locator('select').nth(1).selectOption(ids[1])
  await fields.getByLabel('Порт').fill('443')
  await expect(editor.locator('.react-flow__edge')).toHaveCount(0)
  await editor.getByRole('button',{name:'Добавить поток'}).click()
  await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
  const apiFlows=await (await page.request.get('http://127.0.0.1:8001/api/flows')).json()
  expect(apiFlows.some((flow:{source_id:string;target_id:string})=>flow.source_id===ids[0]&&flow.target_id===ids[1])).toBeFalsy()
})

test('orthogonal router avoids occupied VM cards and returns stable paths',async({page})=>{
  await page.goto('/')
  const result=await page.evaluate(async()=>{
    const {routeAroundNodes}=await import('/src/ObstacleAwareEdge.tsx')
    const obstacle={left:90,top:40,right:210,bottom:160}
    const start={x:0,y:100},end={x:300,y:100}
    const points=routeAroundNodes(start,end,[obstacle])
    const clear=points.slice(1).every((point,index)=>{
      const prev=points[index]
      if(prev.x!==point.x&&prev.y!==point.y)return false
      if(prev.x===point.x)return prev.x<=obstacle.left||prev.x>=obstacle.right||Math.max(prev.y,point.y)<=obstacle.top||Math.min(prev.y,point.y)>=obstacle.bottom
      return prev.y<=obstacle.top||prev.y>=obstacle.bottom||Math.max(prev.x,point.x)<=obstacle.left||Math.min(prev.x,point.x)>=obstacle.right
    })
    return {points,clear}
  })
  expect(result.points.length).toBeGreaterThan(2)
  expect(result.clear).toBe(true)
  expect(result.points[0]).toEqual({x:0,y:100})
  expect(result.points.at(-1)).toEqual({x:300,y:100})
})

test('diagram and manual editor share compact orthogonal grouped flow rendering',async({page})=>{
  const name='Grouped links '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const systemId=(await system.json()).id
  const ids:string[]=[]
  for(const label of ['Web VM','Database VM']){
    const response=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systemId,name:label,kind:'vm'}})
    expect(response.status()).toBe(201)
    ids.push((await response.json()).id)
  }
  for(const port of ['443','8443','9000']){
    const flow=await page.request.post('http://127.0.0.1:8001/api/flows',{data:{source_id:ids[0],target_id:ids[1],name:'Web VM to Database VM '+port,protocol:'HTTPS',port,verification:'draft'}})
    expect(flow.status()).toBe(201)
  }
  await page.goto('/')
  await openSystemComponents(page,name)
  const diagram=page.locator('.miniArchitecture')
  await expect(diagram.locator('.react-flow__edge')).toHaveCount(1)
  await expect(diagram.getByText('3 потока')).toBeVisible()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
  await expect(editor.getByText('3 потока')).toBeVisible()
  await expect(editor.locator('.react-flow__edge-path')).toHaveCount(1)
})

test('neighboring systems toggle reveals cross-system linked components',async({page})=>{
 const stamp=Date.now()
 const names=['Cross source '+stamp,'Cross neighbor '+stamp]
 const systems=[]
 for(const name of names){
  const response=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(response.status()).toBe(201)
  systems.push((await response.json()).id)
 }
 const components=[]
 for(let i=0;i<2;i++){
  const response=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systems[i],name:'Cross VM '+i+' '+stamp,kind:'vm'}})
  expect(response.status()).toBe(201)
  components.push((await response.json()).id)
 }
 const flow=await page.request.post('http://127.0.0.1:8001/api/flows',{data:{source_id:components[0],target_id:components[1],name:'cross system integration',protocol:'HTTPS',verification:'draft'}})
 expect(flow.status()).toBe(201)
 await page.goto('/')
 await openSystemComponents(page,names[0])
 const diagram=page.locator('.miniArchitecture')
 await expect(diagram.locator('.react-flow__node')).toHaveCount(1)
 await page.getByRole('checkbox',{name:'Смежные ИС'}).check()
 await expect(diagram.locator('.react-flow__node')).toHaveCount(2)
 await expect(diagram.locator('.react-flow__edge')).toHaveCount(1)
 await expect(diagram.getByText('ВНЕШНЯЯ ИС')).toBeVisible()
 await page.getByRole('checkbox',{name:'Смежные ИС'}).uncheck()
 await expect(diagram.locator('.react-flow__node')).toHaveCount(1)
})

test('infrastructure diagram defaults to view mode and editing is explicit',async({page})=>{
 const name='ReadOnly graph '+Date.now()
 const response=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
 expect(response.status()).toBe(201)
 await page.goto('/')
 await openSystemComponents(page,name)
 const edit=page.getByRole('button',{name:'Редактировать схему'})
 await expect(edit).toHaveAttribute('aria-pressed','false')
 const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
 await expect(page.locator('[data-active-graph="infrastructure"]')).toBeVisible()
 await expect(editor).toHaveCount(0)
 await edit.click()
 const finish=page.getByRole('button',{name:'Завершить редактирование'})
 await expect(finish).toHaveAttribute('aria-pressed','true')
 await expect(editor).toBeVisible()
 await finish.click()
 await expect(edit).toBeVisible()
})

test('topology starts with all components and no arbitrary selected flow',async({page})=>{
 const stamp=Date.now()
 const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name:'Topology focused '+stamp,kind:'system'}})
 expect(created.status()).toBe(201)
 const id=(await created.json()).id
 const itemIds=[]
 for(const name of ['Sender '+stamp,'Receiver '+stamp,'Unlinked '+stamp]){
   const res=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name,kind:'service'}})
   expect(res.status()).toBe(201)
   itemIds.push((await res.json()).id)
 }
 const f=await page.request.post('http://127.0.0.1:8001/api/flows',{data:{source_id:itemIds[0],target_id:itemIds[1],name:'Topology focused flow',protocol:'HTTPS',verification:'draft'}})
 expect(f.status()).toBe(201)
 await page.goto('/')
 await navigateTo(page,'Топология сетей')
 await page.getByRole('combobox',{name:'Система'}).selectOption(id)
 const diagram=page.locator('.react-flow')
 await page.locator('details.workspaceDisclosure > summary').filter({hasText:'Отображение и направления'}).click()
 await expect(page.getByRole('combobox',{name:'Выбрать поток на схеме'})).toHaveValue('')
 await expect(page.getByRole('checkbox',{name:'Показать компоненты без потоков'})).toBeChecked()
 await expect(diagram.locator('.react-flow__node[data-id^="host:"]')).toHaveCount(3)
 await page.getByRole('checkbox',{name:'Все потоки'}).check()
 await expect(diagram.locator('.react-flow__edge')).toHaveCount(1)
})


test('topology editor creates and updates a flow via API',async({page})=>{
 const stamp=Date.now()
 const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name:'Topology editor '+stamp,kind:'system'}})
 expect(created.status()).toBe(201)
 const id=(await created.json()).id
 for(const name of ['Editor source '+stamp,'Editor target '+stamp]){
  const res=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name,kind:'service'}})
  expect(res.status()).toBe(201)
 }
 await page.goto('/')
 await navigateTo(page,'Топология сетей')
 await page.getByRole('combobox',{name:'Система'}).selectOption(id)
 await page.getByRole('button',{name:'Редактировать топологию'}).click()
 await page.getByRole('button',{name:'+ Создать поток'}).click()
 const dialog=page.getByRole('dialog',{name:'Редактор потока данных'})
 await dialog.getByLabel('Источник').selectOption({label:'Editor source '+stamp})
 await dialog.getByLabel('Получатель').selectOption({label:'Editor target '+stamp})
 await dialog.getByLabel('Название').fill('Editor flow '+stamp)
 await dialog.getByLabel('Протокол').fill('HTTPS')
 await dialog.getByRole('button',{name:'Сохранить поток'}).click()
 await expect(dialog).toHaveCount(0)
 await page.reload()
 await navigateTo(page,'Топология сетей')
 await page.getByRole('combobox',{name:'Система'}).selectOption(id)
 await page.getByRole('checkbox',{name:'Все потоки'}).check()
 await expect(page.locator('.react-flow__edge')).toHaveCount(1)
})

async function uxSystem(page: Page) {
  const name='UX-TEST workspace '+Date.now()+'-'+Math.random().toString(36).slice(2,7)
  const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system',description:'Isolated browser UX scenario'}})
  expect(created.status()).toBe(201)
  const id=(await created.json()).id as string
  const components=[] as string[]
  for(const suffix of ['API','VM']) {
    const result=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name:name+' '+suffix,kind:suffix==='VM'?'vm':'service'}})
    expect(result.status()).toBe(201)
    components.push((await result.json()).id)
  }
  return {id,name,components}
}

test('component group overview opens real members while keeping editor available',async({page})=>{
  const system=await uxSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(system.id)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('combobox',{name:'Группировка компонентов'}).selectOption('environment')
  const diagram=page.locator('[data-active-graph="infrastructure"]')
  await expect(diagram.locator('.react-flow__node')).toHaveCount(1)
  await expect(page.getByRole('button',{name:'Редактировать схему',exact:true})).toBeEnabled()
  await expect(diagram.locator('.react-flow__node').first()).toContainText('2 компонентов')
  await diagram.locator('.react-flow__node').first().click()
  await expect(diagram.locator('.react-flow__node')).toHaveCount(2)
  await page.getByRole('button',{name:'← Ко всем группам'}).click()
  await expect(diagram.locator('.react-flow__node')).toHaveCount(1)
  await page.getByRole('combobox',{name:'Группировка компонентов'}).selectOption('components')
  await expect(diagram.locator('.react-flow__node')).toHaveCount(2)
  await expect(page.getByRole('button',{name:'Редактировать схему',exact:true})).toBeEnabled()
})

test('systems are read-only until editing is explicitly enabled and leaving resets it',async({page})=>{
  const system=await uxSystem(page)
  await page.goto('/')
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  await page.getByRole('textbox',{name:'Фильтр по названию'}).fill(system.name)
  await expect(page.locator('.systemsTable')).toBeVisible()
  await expect(page.locator('.systemsTable').getByRole('button',{name:system.name,exact:true})).toBeVisible()
  await expect(page.locator('.react-flow')).toHaveCount(0)
  await page.getByRole('button',{name:'Общая карта',exact:true}).click()
  await page.getByRole('button',{name:'Логические связи',exact:true}).click()
  await page.getByRole('textbox',{name:'Поиск на карте'}).fill(system.name)
  const diagram=page.locator('.homeMapGraph')
  const node=diagram.locator('.react-flow__node').filter({hasText:system.name})
  await expect(node).toBeVisible()
  const edit=page.getByRole('button',{name:'Редактировать схему',exact:true})
  await expect(edit).toHaveAttribute('aria-pressed','false')
  await expect(diagram.locator('.react-flow__controls-interactive')).toHaveCount(0)
  const position=await node.evaluate(element=>(element as HTMLElement).style.transform)
  const box=await node.boundingBox()
  expect(box).toBeTruthy()
  const mutations: string[]=[]
  page.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/api/relations'))mutations.push(request.url())})
  await page.mouse.move(box!.x+box!.width/2,box!.y+20)
  await page.mouse.down()
  await page.mouse.move(box!.x+box!.width/2+90,box!.y+70,{steps:8})
  await page.mouse.up()
  await expect.poll(()=>node.evaluate(element=>(element as HTMLElement).style.transform)).toBe(position)
  expect(mutations).toEqual([])
  await edit.click()
  await expect(page.getByRole('button',{name:'Завершить редактирование',exact:true})).toHaveAttribute('aria-pressed','true')
  await node.scrollIntoViewIfNeeded()
  const dragBox=(await node.boundingBox())!
  const x=dragBox.x+dragBox.width/2, y=dragBox.y+dragBox.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+70,y+25,{steps:10})
  await page.mouse.up()
  await expect.poll(()=>node.evaluate(el=>(el as HTMLElement).style.transform)).not.toBe(position)
  const saved=page.waitForResponse(r=>/\/api\/diagrams(?:\/[^/]+)?$/.test(r.url())&&['PUT','POST'].includes(r.request().method()))
  await page.getByRole('button',{name:'Сохранить изменения',exact:true}).click()
  const response=await saved
  expect(response.ok()).toBe(true)
  expect((await response.json()).positions[system.id]).toEqual({x:expect.any(Number),y:expect.any(Number)})
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  await page.getByRole('button',{name:'Общая карта',exact:true}).click()
  await page.getByRole('button',{name:'Логические связи',exact:true}).click()
  await expect(edit).toHaveAttribute('aria-pressed','false')
})

test('overview passport and components retain the same system context',async({page})=>{
  const system=await uxSystem(page)
  await page.goto('/')
  await page.getByRole('textbox',{name:'Поиск на карте'}).fill(system.name)
  const searchResults=page.getByRole('region',{name:'Результаты поиска по архитектуре'})
  await searchResults.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+system.name}).click()
  const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(passport.getByRole('heading',{name:system.name,exact:true})).toBeVisible()
  await expect(page.locator('.homeMapGraph')).toBeVisible()
  await passport.getByRole('button',{name:'Закрыть правую панель'}).click()
  await searchResults.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+system.name}).click()
  await expect(passport.getByRole('heading',{name:system.name,exact:true})).toBeVisible()
  await passport.getByRole('button',{name:/Перейти к архитектуре ИС|Показать компоненты этой ИС/}).click()
  await expect(page.getByRole('combobox',{name:'Система компонентов'})).toHaveValue(system.id)
  await expect(page.locator('[data-active-graph="infrastructure"] .react-flow__node')).toHaveCount(2)
  await expect(passport).toHaveCount(0)
})

test('right inspector dismisses on outside click and Escape',async({page})=>{
  const system=await uxSystem(page)
  await page.goto('/')
  await page.getByRole('textbox',{name:'Поиск на карте'}).fill(system.name)
  const searchResults=page.getByRole('region',{name:'Результаты поиска по архитектуре'})
  const open=searchResults.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+system.name})
  const inspector=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await open.click()
  await expect(inspector).toBeVisible()
  await page.getByRole('textbox',{name:'Поиск на карте'}).click()
  await expect(inspector).toHaveCount(0)
  await open.click()
  await expect(inspector).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(inspector).toHaveCount(0)
})

test('passport buttons inside separate map nodes always open the matching system',async({page})=>{
  const first='Passport A '+Date.now()
  const second='Passport B '+Date.now()
  for(const name of [first,second]){
    const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
    expect(created.status()).toBe(201)
  }
  await page.goto('/')
  const inspector=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  for(const name of [first,second,first]){
    await page.getByRole('textbox',{name:'Поиск на карте'}).fill(name)
    const searchResults=page.getByRole('region',{name:'Результаты поиска по архитектуре'})
    await searchResults.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+name}).click()
    await expect(inspector.getByRole('heading',{name,exact:true})).toBeVisible()
  }
})

test('component views are exclusive and bulk actions appear with a selection',async({page})=>{
  const system=await uxSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(system.id)
  const views=page.getByRole('group',{name:'Представление компонентов'})
  await views.getByRole('button',{name:'Реестр',exact:true}).click()
  const registry=page.getByRole('region',{name:'Архитектурный реестр'})
  await expect(registry).toBeVisible()
  await expect(page.locator('.infraGrid')).toHaveCount(0)
  await expect(page.locator('[data-active-graph="infrastructure"]')).toHaveCount(0)
  await expect(page.getByLabel('Массовое изменение',{exact:true})).toHaveCount(0)
  await registry.getByRole('checkbox',{name:'Выбрать все отображаемые'}).check()
  await expect(page.getByLabel('Массовое изменение',{exact:true})).toBeVisible()
  await views.getByRole('button',{name:'Карточки',exact:true}).click()
  await expect(registry).toHaveCount(0)
  await expect(page.locator('.infraGrid .infraCard')).toHaveCount(2)
  await views.getByRole('button',{name:'Схема',exact:true}).click()
  await expect(page.locator('.infraGrid')).toHaveCount(0)
  await expect(page.locator('[data-active-graph="infrastructure"] .react-flow__node')).toHaveCount(2)
  await expect(page.getByRole('button',{name:'Редактировать схему',exact:true})).toHaveAttribute('aria-pressed','false')
})

test('registry columns are configurable and persist after reload',async({page})=>{
  await uxSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  const registry=page.getByRole('region',{name:'Архитектурный реестр'})
  await expect(registry).toBeVisible()
  await expect(registry.locator('.architectureRegistryTableWrap th').filter({hasText:'Владелец'})).toHaveCount(0)
  await registry.locator('.registryColumnPicker summary').click()
  await registry.getByRole('group',{name:'Видимые столбцы реестра'}).getByRole('checkbox',{name:'Владелец'}).check()
  await expect(registry.locator('.architectureRegistryTableWrap th').filter({hasText:'Владелец'})).toHaveCount(1)
  await page.reload()
  await openWorkspace(page,'Компоненты')
  await expect(page.getByRole('region',{name:'Архитектурный реестр'}).locator('.architectureRegistryTableWrap th').filter({hasText:'Владелец'})).toBeVisible()
})

test('component view choice survives a reload',async({page})=>{
  await uxSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  const views=page.getByRole('group',{name:'Представление компонентов'})
  await views.getByRole('button',{name:'Карточки',exact:true}).click()
  await expect(page.locator('.infraGrid .infraCard').first()).toBeVisible()
  await page.reload()
  await openWorkspace(page,'Компоненты')
  await expect(page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Карточки',exact:true})).toHaveAttribute('aria-pressed','true')
})

test('access dialog masks the password, contains focus and returns focus on Escape',async({page})=>{
  await page.goto('/')
  const trigger=page.getByRole('button',{name:'Войти в рабочее пространство',exact:true})
  await trigger.click()
  const dialog=page.getByRole('dialog',{name:'Вход в Architecture Hub'})
  const key=dialog.getByLabel('Пароль',{exact:true})
  await expect(key).toHaveAttribute('type','password')
  await key.fill('UX-TEST-unsent-password')
  await dialog.getByRole('button',{name:'Войти',exact:true}).focus()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button',{name:'Закрыть вход'})).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button',{name:'Войти',exact:true})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(key).toHaveValue('')
})

test('opening an editor dismisses the create menu and does not stack dialogs',async({page})=>{
  await page.goto('/')
  const menu=page.locator('.globalCommands details.layerActions')
  await menu.locator('summary').click()
  await menu.getByRole('button',{name:'Система',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Создать объект архитектуры'})
  await expect(dialog).toBeVisible()
  await expect(menu).not.toHaveAttribute('open','')
  await expect(page.locator('.editorBackdrop')).toHaveCount(1)
  await dialog.getByRole('button',{name:'Закрыть ×'}).click()
  await expect(page.locator('.editorBackdrop')).toHaveCount(0)
  await menu.locator('summary').click()
  await menu.getByRole('button',{name:'Поток',exact:true}).click()
  await expect(page.getByRole('dialog',{name:'Редактор потока'})).toBeVisible()
  await expect(menu).not.toHaveAttribute('open','')
  await expect(page.locator('.editorBackdrop')).toHaveCount(1)
})

test('action menus close after choosing an action, outside click and Escape',async({page})=>{
  await page.goto('/')
  const menu=page.locator('.globalCommands details.layerActions')
  const trigger=menu.locator('summary')
  await trigger.click()
  await menu.getByRole('button',{name:'Система',exact:true}).click()
  await expect(menu).not.toHaveAttribute('open','')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog',{name:'Создать объект архитектуры'})).toHaveCount(0)
  await trigger.click()
  await page.keyboard.press('Escape')
  await expect(menu).not.toHaveAttribute('open','')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.getByRole('textbox',{name:'Поиск на карте'}).click({position:{x:12,y:12}})
  await expect(menu).not.toHaveAttribute('open','')
})

for(const width of [390,768,1440]) {
  test('workspace navigation and content stay within viewport at '+width+'px',async({page})=>{
    await page.setViewportSize({width,height:900})
    const errors: string[]=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto('/')
    const assertNoOverflow=async()=>{
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true)
      const main=page.locator('main.main')
      const box=await main.boundingBox()
      expect(box).toBeTruthy()
      expect(box!.x+box!.width).toBeLessThanOrEqual(width+1)
    }
    await assertNoOverflow()
    await expect(page.locator('aside.sidebar')).toHaveCount(0)
    await assertNoOverflow()
    for(const name of ['Системы','Компоненты','Потоки и связи']) {
      const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
      if(name==='Компоненты'){await openWorkspace(page,'Компоненты');await assertNoOverflow();continue}
      await nav.getByRole('button',{name,exact:true}).click()
      await assertNoOverflow()
    }
    for(const section of ['Реестр сетей','Топология сетей','Инциденты'] as const) {
      await navigateTo(page,section)
      await assertNoOverflow()
    }
    expect(errors).toEqual([])
  })
}

test('topology fits tall groups after loading, resize and catalog collapse',async({page})=>{
  const name='UX-TEST tall topology '+Date.now()
  const created=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(created.status()).toBe(201)
  const id=(await created.json()).id
  for(let i=0;i<25;i++){
    const item=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:id,name:name+' VM '+i,kind:'vm'}})
    expect(item.status()).toBe(201)
  }
  await page.goto('/')
  await navigateTo(page,'Топология сетей')
  await page.getByRole('combobox',{name:'Система',exact:true}).selectOption(id)
  const canvas=page.locator('.topologyCanvas')
  await expect(canvas.locator('.react-flow__node[data-id^="host:"]')).toHaveCount(25)
  const contained=()=>canvas.evaluate(root=>{
    const box=root.getBoundingClientRect()
    // Canvas border and fractional CSS scaling can differ by a few device pixels.
    // A 4 CSS-pixel tolerance still detects any materially clipped graph node.
    const tolerance=4
    return [...root.querySelectorAll('.react-flow__node')].every(node=>{
      const r=node.getBoundingClientRect()
      return r.left>=box.left-tolerance&&r.right<=box.right+tolerance&&r.top>=box.top-tolerance&&r.bottom<=box.bottom+tolerance
    })
  })
  const initial=await canvas.evaluate(root=>{
    const box=root.getBoundingClientRect()
    const nodes=[...root.querySelectorAll('.react-flow__node')].map(node=>{
      const r=node.getBoundingClientRect()
      return {id:node.getAttribute('data-id'),x:Math.round(r.left-box.left),y:Math.round(r.top-box.top),right:Math.round(r.right-box.right),bottom:Math.round(r.bottom-box.bottom)}
    })
    return {canvas:{width:box.width,height:box.height},viewport:root.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform,clipped:nodes.filter(n=>n.x< -4||n.y< -4||n.right>box.width+4||n.bottom>box.height+4).slice(0,5)}
  })
  console.log('TOPOLOGY_INITIAL_DIAGNOSTICS',JSON.stringify(initial))
  await expect.poll(contained).toBe(true)
  await expect(page.locator('aside.sidebar')).toHaveCount(0)
  await expect.poll(contained).toBe(true)
  await page.setViewportSize({width:1000,height:720})
  // ResizeObserver and React Flow update the viewport asynchronously.
  // Allow the final measured layout to settle without weakening containment.
  const samples: Array<{t:number;ok:boolean; transform:string|null; bad:string[]}>=[]
  const since=Date.now()
  try {
    await expect.poll(async()=>{
      const sample=await canvas.evaluate(root=>{
        const box=root.getBoundingClientRect()
        const bad=[...root.querySelectorAll('.react-flow__node')].filter(node=>{
          const r=node.getBoundingClientRect()
          return r.left<box.left-4||r.right>box.right+4||r.top<box.top-4||r.bottom>box.bottom+4
        }).map(n=>{const r=n.getBoundingClientRect();return [n.getAttribute('data-id')||'unknown',r.left-box.left,r.top-box.top,r.right-box.right,r.bottom-box.bottom].map(String).join(':')})
        return {ok:bad.length===0,transform:root.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform||null,bad:bad.slice(0,3)}
      })
      if(samples.length<50)samples.push({t:Date.now()-since,...sample})
      return sample.ok
    },{timeout:15000,intervals:[100,250,500]}).toBe(true)
  } catch (error) {
    console.log('TOPOLOGY_RESIZE_SAMPLES',JSON.stringify(samples))
    const diagnostics=await canvas.evaluate(root=>{
      const box=root.getBoundingClientRect()
      const nodes=[...root.querySelectorAll('.react-flow__node')].map(node=>{
        const r=node.getBoundingClientRect()
        return {id:node.getAttribute('data-id'),left:Math.round(r.left-box.left),right:Math.round(r.right-box.right),top:Math.round(r.top-box.top),bottom:Math.round(r.bottom-box.bottom)}
      })
      const pane=root.querySelector('.react-flow__viewport') as HTMLElement|null
      return {canvas:{width:box.width,height:box.height},transform:pane?.style.transform,clipped:nodes.filter(n=>n.left< -2||n.top< -2||n.right>box.width+2||n.bottom>box.height+2).slice(0,12)}
    })
    console.log('TOPOLOGY_RESIZE_DIAGNOSTICS',JSON.stringify(diagnostics))
    throw error
  }
})


test('flow attribute drawer reuses dictionary fields for distinct business consumers',async({page})=>{
  const suffix=String(Date.now())+'-'+crypto.randomUUID().slice(0,8)
  const code='employee.name.'+suffix
  const create=async(path:string,data:Record<string,unknown>)=>{
    const result=await page.request.post('http://127.0.0.1:8001'+path,{data})
    expect(result.status(),await result.text()).toBe(201)
    return (await result.json()).id as string
  }
  const hr=await create('/api/objects',{kind:'system',name:'HR '+suffix})
  const hub=await create('/api/objects',{kind:'system',name:'EIBD '+suffix})
  const portal=await create('/api/objects',{kind:'system',name:'Portal '+suffix})
  const support=await create('/api/objects',{kind:'system',name:'Support '+suffix})
  const hrVm=await create('/api/infra',{system_id:hr,kind:'service',name:'Export '+suffix})
  const hubVm=await create('/api/infra',{system_id:hub,kind:'service',name:'Import '+suffix})
  const flow=await create('/api/flows',{source_id:hrVm,target_id:hubVm,name:'Employee flow '+suffix})
  const category=await create('/api/business/categories',{name:'HR processes '+suffix})
  const directory=await create('/api/business/processes',{category_id:category,name:'Directory '+suffix})
  const servicing=await create('/api/business/processes',{category_id:category,name:'Servicing '+suffix})
  await page.goto('/')
  await openWorkspace(page,'Потоки')
  await page.getByRole('button',{name:'Employee flow '+suffix,exact:true}).click()
  await page.locator('.flowToolsActions').getByRole('button',{name:'Атрибуты',exact:true}).click()
  const drawer=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
  await expect(drawer).toBeVisible()
  await drawer.getByRole('tab',{name:/Справочник/}).click()
  await drawer.getByRole('button',{name:'+ Атрибут',exact:true}).click()
  await drawer.getByRole('textbox',{name:'Уникальный код'}).fill(code)
  await drawer.getByRole('textbox',{name:'Название',exact:true}).fill('ФИО')
  await drawer.getByRole('button',{name:'Сохранить атрибут'}).click()
  // Display names are not unique; a previous run can leave another ФИО.
  const catalogRow=drawer.locator('article.flowDataRow').filter({has:page.getByText(code,{exact:true})})
  await expect(catalogRow).toHaveCount(1)
  await expect(catalogRow.getByText('ФИО',{exact:true})).toBeVisible()
  const catalogResponse=await page.request.get('http://127.0.0.1:8001/api/data-attributes')
  expect(catalogResponse.ok()).toBeTruthy()
  const definitions=(await catalogResponse.json() as {id:string;code:string}[]).filter(item=>item.code===code)
  expect(definitions).toHaveLength(1)
  const attributeId=definitions[0].id
  await drawer.getByRole('tab',{name:'Данные потока'}).click()
  await drawer.getByRole('combobox',{name:'Выбрать поток для атрибутов'}).selectOption(flow)
  await drawer.getByRole('combobox',{name:'Атрибут для привязки'}).selectOption(attributeId)
  await drawer.getByRole('combobox',{name:'Потребитель атрибута'}).selectOption(portal)
  await drawer.getByRole('combobox',{name:'Процесс атрибута'}).selectOption(directory)
  await drawer.getByRole('button',{name:'Привязать',exact:true}).click()
  // Unique field count and contextual binding count are separate concepts.
  const count=drawer.getByLabel('Уникальные атрибуты выбранного контекста')
  const rows=drawer.getByLabel('Состав данных выбранного потока').locator('article.flowDataRow')
  await expect(count).toHaveText('1 из 1 уникальных атрибутов')
  await expect(drawer.getByText('1 из 1 привязок к потребителям и процессам',{exact:true})).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('code')).toHaveText(code)
  await expect(rows).toContainText('Portal '+suffix+' · Directory '+suffix)
  await drawer.getByRole('combobox',{name:'Атрибут для привязки'}).selectOption(attributeId)
  await drawer.getByRole('combobox',{name:'Потребитель атрибута'}).selectOption(support)
  await drawer.getByRole('combobox',{name:'Процесс атрибута'}).selectOption(servicing)
  await drawer.getByRole('button',{name:'Привязать',exact:true}).click()
  await expect(drawer.getByText('2 из 2 привязок к потребителям и процессам',{exact:true})).toBeVisible()
  await expect(count).toHaveText('1 из 1 уникальных атрибутов')
  await expect(rows).toHaveCount(2)
  const readMap=async()=>{
    const result=await page.request.get('http://127.0.0.1:8001/api/flows/'+flow+'/data-map')
    expect(result.ok()).toBeTruthy()
    return result.json() as Promise<{flow_id:string;revision:string;attributes:{id:string;attribute_id:string;code:string;process_id:string;consumer_system_id:string}[]}>
  }
  const both=await readMap()
  expect(both.flow_id).toBe(flow)
  expect(both.attributes).toHaveLength(2)
  expect(new Set(both.attributes.map(row=>row.id)).size).toBe(2)
  expect(new Set(both.attributes.map(row=>row.attribute_id))).toEqual(new Set([attributeId]))
  expect(both.attributes.map(row=>[row.consumer_system_id,row.process_id]).sort()).toEqual([[portal,directory],[support,servicing]].sort())
  await drawer.getByRole('combobox',{name:'Фильтр системы-потребителя'}).selectOption(portal)
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('code')).toHaveText(code)
  await expect(rows).toContainText('Portal '+suffix+' · Directory '+suffix)
  await expect(count).toHaveText('1 из 1 уникальных атрибутов')
  await drawer.getByRole('combobox',{name:'Фильтр системы-потребителя'}).selectOption(support)
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('code')).toHaveText(code)
  await expect(rows).toContainText('Support '+suffix+' · Servicing '+suffix)
  await expect(count).toHaveText('1 из 1 уникальных атрибутов')
  expect(await readMap()).toEqual(both)
  await drawer.getByRole('button',{name:'Закрыть справочник'}).click()
  await expect(drawer).toHaveCount(0)
})


test('system passport opens data relationships and drills into per-consumer attributes',async({page})=>{
  const suffix=String(Date.now())
  async function create(path:string,data:Record<string,unknown>){
    const response=await page.request.post('http://127.0.0.1:8001'+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json()).id as string
  }
  const src=await create('/api/objects',{kind:'system',name:'ЗУП '+suffix})
  const dst=await create('/api/objects',{kind:'system',name:'ЕИБД '+suffix})
  const consumer=await create('/api/objects',{kind:'system',name:'Телефонный справочник '+suffix})
  const srcVm=await create('/api/infra',{system_id:src,kind:'service',name:'HR Export '+suffix})
  const dstVm=await create('/api/infra',{system_id:dst,kind:'service',name:'HR Import '+suffix})
  const flow=await create('/api/flows',{source_id:srcVm,target_id:dstVm,name:'HR interchange '+suffix})
  const attr=await create('/api/data-attributes',{code:'staff.full_name.'+suffix,name:'ФИО сотрудника',data_type:'string',sensitivity:'personal'})
  const cat=await create('/api/business/categories',{name:'HR category '+suffix})
  const process=await create('/api/business/processes',{category_id:cat,name:'Phone directory '+suffix})
  await create('/api/flow-data-uses',{flow_id:flow,attribute_id:attr,consumer_system_id:consumer,process_id:process,purpose:'Отображение в справочнике'})
  await page.goto('/')
  await openSystemInRegistry(page,'ЗУП '+suffix)
  const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await passport.getByRole('button',{name:'Потоки',exact:true}).click()
  await passport.getByRole('button',{name:'Карта потоков и атрибутов ИС'}).click()
  const drawer=page.getByRole('dialog',{name:'Карта данных информационной системы'})
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText('HR interchange '+suffix)
  await expect(drawer).toContainText('1 потоков')
  await drawer.getByRole('button',{name:/HR interchange/}).click()
  await expect(drawer.getByRole('region',{name:'Атрибуты выбранного потока ИС'})).toContainText('ФИО сотрудника')
  await expect(drawer.getByRole('region',{name:'Атрибуты выбранного потока ИС'})).toContainText('Телефонный справочник '+suffix)
  await drawer.getByRole('button',{name:'Телефонный справочник '+suffix}).click()
  await expect(drawer.getByRole('region',{name:'Атрибуты выбранного потока ИС'})).toContainText('ФИО сотрудника')
  await drawer.getByRole('button',{name:'Открыть состав данных'}).click()
  const flowDrawer=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
  await expect(flowDrawer).toBeVisible()
  await expect(flowDrawer.getByRole('combobox',{name:'Выбрать поток для атрибутов'})).toHaveValue(flow)
})

test('declare a flow path through existing VRF and security appliance',async({page})=>{
  const suffix=String(Date.now())
  async function create(path:string,data:Record<string,unknown>){
    const result=await page.request.post('http://127.0.0.1:8001'+path,{data})
    expect(result.status(),await result.text()).toBe(201)
    return (await result.json()).id as string
  }
  const system=await create('/api/objects',{kind:'system',name:'Net test '+suffix})
  const source=await create('/api/infra',{kind:'vm',system_id:system,name:'Source '+suffix})
  const target=await create('/api/infra',{kind:'vm',system_id:system,name:'Target '+suffix})
  const flow=await create('/api/flows',{source_id:source,target_id:target,name:'Path '+suffix})
  const vrf=await create('/api/networks',{kind:'vrf',name:'VRF '+suffix})
  await page.goto('/')
  await openWorkspace(page,'Потоки')
  await page.getByRole('button',{name:'Path '+suffix,exact:true}).click()
  await page.locator('.flowToolsActions').getByRole('button',{name:'Маршрут',exact:true}).click()
  const drawer=page.getByRole('dialog',{name:'Технический маршрут потока'})
  await expect(drawer).toBeVisible()
  await drawer.getByRole('tab',{name:/Справочник объектов/}).click()
  await drawer.getByRole('button',{name:'+ Объект'}).click()
  await drawer.getByRole('textbox',{name:'Название'}).fill('PTAF '+suffix)
  await drawer.getByRole('combobox',{name:'Тип'}).selectOption('ptaf')
  await drawer.getByRole('button',{name:'Сохранить объект'}).click()
  await drawer.getByRole('tab',{name:'Маршрут данных'}).click()
  await drawer.getByRole('combobox',{name:'Поток для сетевого маршрута'}).selectOption(flow)
  await drawer.getByRole('combobox',{name:'Добавить объект в маршрут'}).selectOption('segment:'+vrf)
  await drawer.getByRole('button',{name:'+ Добавить',exact:true}).click()
  await drawer.getByRole('combobox',{name:'Добавить объект в маршрут'}).selectOption({label:'PTAF · PTAF '+suffix})
  await drawer.getByRole('button',{name:'+ Добавить',exact:true}).click()
  await expect(drawer.getByRole('region',{name:'Шаги технического маршрута'})).toContainText('VRF '+suffix)
  await expect(drawer.getByRole('region',{name:'Шаги технического маршрута'})).toContainText('PTAF '+suffix)
  await drawer.getByRole('button',{name:'Сохранить маршрут'}).click()
  await expect(drawer.getByRole('button',{name:'Изменений нет'})).toBeDisabled()
  await drawer.getByRole('button',{name:'Закрыть маршрут'}).click()
   await page.locator('.flowToolsActions').getByRole('button',{name:'Маршрут',exact:true}).click()
  const saved=page.getByRole('dialog',{name:'Технический маршрут потока'})
  await saved.getByRole('combobox',{name:'Поток для сетевого маршрута'}).selectOption(flow)
  await expect(saved.getByRole('region',{name:'Шаги технического маршрута'})).toContainText('PTAF '+suffix)
  await saved.getByRole('button',{name:'Закрыть маршрут'}).click()
  await page.locator('.flowToolsActions').getByRole('button',{name:'СЗИ',exact:true}).click()
  await expect(saved.getByRole('tab',{name:'СЗИ потока'})).toHaveAttribute('aria-selected','true')
  await saved.getByRole('combobox',{name:'Поток',exact:true}).selectOption(flow)
  await expect(saved.getByRole('listitem')).toHaveText('PTAF '+suffix)

})

test('systems and components each retain their own URL and section after reload',async({page})=>{
  await page.goto('/')
  const systems=page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true})
  await systems.click()
  await expect(page).toHaveURL(/\/systems$/)
  await page.reload()
  await expect(systems).toHaveClass(/current/)
  await page.locator('.systemsWorkspaceActions').getByRole('button',{name:'Компоненты',exact:true}).click()
  await expect(page).toHaveURL(/\/components$/)
  await page.reload()
  await expect(page.getByRole('group',{name:'Представление компонентов'})).toBeVisible()
  await expect(systems).toHaveClass(/current/)
})

test('flows retain their own URL and section after reload',async({page})=>{
  await page.goto('/')
  const flows=page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Потоки и связи',exact:true})
  await flows.click()
  await expect(page).toHaveURL(/\/flows\?map=business$/)
  await page.reload()
  await expect(flows).toHaveClass(/current/)
})

test('network registry and topology retain distinct URLs and sections after reload',async({page})=>{
  await page.goto('/')
  await navigateTo(page,'Реестр сетей')
  await expect(page).toHaveURL(/\/networks$/)
  await page.reload()
  await expect(page.getByRole('heading',{name:'Сети'})).toBeVisible()
  await navigateTo(page,'Топология сетей')
  await expect(page).toHaveURL(/\/topology$/)
  await page.reload()
  await expect(page.getByRole('button',{name:'Редактировать топологию'})).toBeVisible()
})

test('direct links preserve system context and browser back-forward navigation',async({page})=>{
  const name='Deep link '+Date.now()
  const response=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(response.status()).toBe(201)
  const id=(await response.json()).id
  await page.goto('/components?system='+id)
  await expect(page.getByRole('combobox',{name:'Система компонентов'})).toHaveValue(id)
  await page.reload()
  await expect(page.getByRole('combobox',{name:'Система компонентов'})).toHaveValue(id)
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Потоки и связи',exact:true}).click()
  await expect(page).toHaveURL(/\/flows\?map=business$/)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp('/components\\?system='+id+'$'))
  await expect(page.getByRole('combobox',{name:'Система компонентов'})).toHaveValue(id)
  await page.goForward()
  await expect(page).toHaveURL(/\/flows\?map=business$/)
  await expect(page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Потоки и связи',exact:true})).toHaveClass(/current/)
})

test('all secondary workspaces have directly accessible routes',async({page})=>{
  const paths=['/business','/networks','/topology','/incidents','/knowledge']
  for(const path of paths){
    await page.goto(path)
    await expect(page).toHaveURL(new RegExp(path+'$'))
    await expect(page.getByRole('navigation',{name:'Разделы архитектуры'})).toBeVisible()
    await expect(page.locator('main.main')).toBeVisible()
  }
})

test('VM node explains purpose and its owning system, and opens right-side passport',async({page})=>{
  const name='VM Context '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const systemId=(await system.json()).id
  const vm=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{
    system_id:systemId,kind:'vm',name:'HR-APP-01',description:'Обработка кадровых событий',details:{environment:'PROD'}
  }})
  expect(vm.status()).toBe(201)
  await page.goto('/')
  await openSystemComponents(page,name)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  const node=page.locator('.miniArchitecture .react-flow__node').filter({hasText:'HR-APP-01'})
  await expect(node).toContainText(name)
  await expect(node).toContainText('Обработка кадровых событий')
  await node.getByRole('button',{name:'Открыть паспорт компонента: HR-APP-01'}).click()
  const drawer=page.getByRole('dialog',{name:'Карточка компонента HR-APP-01'})
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText('Обработка кадровых событий')
  await drawer.getByRole('button',{name:'Закрыть карточку компонента'}).click()
  await expect(drawer).toHaveCount(0)
})

test('incidents edit in a dismissible drawer rather than under the list',async({page})=>{
  await page.goto('/')
  await navigateTo(page,'Инциденты')
  await page.getByRole('button',{name:'Создать инцидент'}).click()
  const drawer=page.getByRole('dialog',{name:'Редактор инцидента'})
  await expect(drawer).toBeVisible()
  await drawer.getByRole('textbox',{name:'Название'}).fill('Черновик инцидента')
  page.once('dialog',dialog=>void dialog.accept())
  await drawer.getByRole('button',{name:/Отмена/}).first().click()
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('.incidentDetail')).toHaveCount(0)
})

test('architecture board stages VM and flow changes before reviewed commit',async({page})=>{
  const name='Board review '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const systemId=(await system.json()).id
  const first=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systemId,name:'Existing source',kind:'vm'}})
  expect(first.status()).toBe(201)
  await page.goto('/')
  await openSystemComponents(page,name)
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor.getByRole('toolbar',{name:'Инструменты архитектуры'})).toBeVisible()
  await editor.getByRole('button',{name:'+ ВМ'}).click()
  await editor.getByPlaceholder('Новая ВМ').fill('Added in board')
  await editor.getByRole('button',{name:'Разместить на схеме'}).click()
  await expect(editor).toContainText('1 изменений')
  await expect.poll(async()=> (await (await page.request.get('http://127.0.0.1:8001/api/infra?system_id='+systemId)).json()).length).toBe(1)
  await editor.getByRole('button',{name:'→ Поток'}).click()
  const fields=editor.locator('.boardToolFields').first()
  await fields.getByLabel('Откуда').selectOption((await first.json()).id)
  await fields.locator('select').nth(1).selectOption({label:'Added in board'})
  await fields.getByLabel('Порт').fill('443')
  await fields.getByRole('button',{name:'Добавить поток'}).click()
  await editor.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill('Board review smoke test')
  await editor.getByRole('button',{name:/Проверить изменения/}).click()
  const dialog=page.getByRole('dialog',{name:'Подтверждение изменений'})
  await expect(dialog).toContainText('2 операций')
  await expect(dialog).toContainText('443')
  await dialog.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  await expect(dialog).toHaveCount(0)
  const infrastructure=await (await page.request.get('http://127.0.0.1:8001/api/infra')).json()
  expect(infrastructure.some((x:{name:string})=>x.name==='Added in board')).toBeTruthy()
  const flowList=await (await page.request.get('http://127.0.0.1:8001/api/flows')).json()
  expect(flowList.some((x:{port:string;name:string})=>x.port==='443'&&x.name.includes('Added in board'))).toBeTruthy()
})


test('edge exits follow all four actual handle directions',async({page})=>{
  await page.goto('/')
  const result=await page.evaluate(async()=>{
    const {portExit}=await import('/src/ObstacleAwareEdge.tsx')
    const point={x:100,y:200}
    return {
      left:portExit(point,'left' as never),right:portExit(point,'right' as never),
      top:portExit(point,'top' as never),bottom:portExit(point,'bottom' as never)
    }
  })
  expect(result).toEqual({left:{x:78,y:200},right:{x:122,y:200},top:{x:100,y:178},bottom:{x:100,y:222}})
})

test('obstacle router supports horizontal connections around a blocking card',async({page})=>{
  await page.goto('/')
  const result=await page.evaluate(async()=>{
    const {portExit,routeAroundNodes}=await import('/src/ObstacleAwareEdge.tsx')
    const start=portExit({x:0,y:100},'right' as never)
    const end=portExit({x:300,y:100},'left' as never)
    const blocker={left:90,top:40,right:210,bottom:160}
    const points=routeAroundNodes(start,end,[blocker])
    return {start,end,points}
  })
  expect(result.start).toEqual({x:22,y:100})
  expect(result.end).toEqual({x:278,y:100})
  expect(result.points.length).toBeGreaterThan(2)
  for(const [i,p] of result.points.entries())if(i){
    const prev=result.points[i-1]
    expect(p.x===prev.x||p.y===prev.y).toBe(true)
    if(p.y===prev.y&&p.y>40&&p.y<160)expect(Math.max(p.x,prev.x)<=90||Math.min(p.x,prev.x)>=210).toBe(true)
    if(p.x===prev.x&&p.x>90&&p.x<210)expect(Math.max(p.y,prev.y)<=40||Math.min(p.y,prev.y)>=160).toBe(true)
  }
})


test('board VM inspector opens on the right and highlights related dependencies',async({page})=>{
  const name='Inspector '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const systemId=(await system.json()).id
  const first=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systemId,name:'Source VM',kind:'vm',description:'Handles requests'}})
  const second=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systemId,name:'Target VM',kind:'vm'}})
  expect(first.status()).toBe(201)
  expect(second.status()).toBe(201)
  const flow=await page.request.post('http://127.0.0.1:8001/api/flows',{data:{source_id:(await first.json()).id,target_id:(await second.json()).id,name:'Request flow'}})
  expect(flow.status()).toBe(201)
  await page.goto('/')
  await openSystemComponents(page,name)
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await editor.locator('.react-flow__node').filter({hasText:'Source VM'}).click()
  const inspector=page.getByRole('dialog',{name:'Паспорт компонента Source VM'})
  await expect(inspector).toBeVisible()
  await expect(inspector).toContainText('Handles requests')
  await expect(inspector).toContainText('Request flow')
  await inspector.getByRole('checkbox',{name:'Выделить зависимости'}).check()
  await expect(inspector.getByRole('checkbox',{name:'Выделить зависимости'})).toBeChecked()
  await inspector.getByRole('button',{name:'Закрыть паспорт'}).click()
  await expect(inspector).toHaveCount(0)
})


test('board VM passport edits require preview and explicit audited commit',async({page})=>{
  const name='Passport edit '+Date.now()
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name,kind:'system'}})
  expect(system.status()).toBe(201)
  const systemId=(await system.json()).id
  const created=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:systemId,name:'Original VM',kind:'vm',description:'Old description'}})
  expect(created.status()).toBe(201)
  const vmId=(await created.json()).id
  await page.goto('/')
  await openSystemComponents(page,name)
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await editor.locator('.react-flow__node').filter({hasText:'Original VM'}).click()
  const inspector=page.getByRole('dialog',{name:'Паспорт компонента Original VM'})
  await inspector.getByRole('button',{name:'Редактировать паспорт'}).click()
  await inspector.getByRole('textbox',{name:'Название компонента'}).fill('Updated VM')
  await inspector.getByRole('textbox',{name:'Описание компонента'}).fill('Updated description')
  await inspector.getByRole('textbox',{name:'Назначение компонента'}).fill('Application server')
  await inspector.getByRole('textbox',{name:'Среда компонента'}).fill('test')
  await inspector.getByRole('button',{name:'Добавить в черновик'}).click()
  const fetchVM=async()=> (await (await page.request.get('http://127.0.0.1:8001/api/infra?system_id='+systemId)).json()).find((x:{id:string})=>x.id===vmId)
  expect((await fetchVM()).name).toBe('Original VM')
  await editor.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill('Update VM passport')
  await editor.getByRole('button',{name:/Проверить изменения/}).click()
  const confirmation=page.getByRole('dialog',{name:'Подтверждение изменений'})
  await expect(confirmation).toContainText('Updated VM')
  await confirmation.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  await expect(confirmation).toHaveCount(0)
  await expect.poll(async()=> (await fetchVM()).name).toBe('Updated VM')
  expect((await fetchVM()).details.purpose).toBe('Application server')
})


test('compact layout wraps tall dependency columns without overlap',async({page})=>{
 await page.goto('/')
 const result=await page.evaluate(async()=>{
  const {compactComponentLayout}=await import('/src/graphLayout.ts')
  const ids=['root',...Array.from({length:18},(_,i)=>'target-'+i)]
  const edges=ids.slice(1).map(id=>({source:'root',target:id}))
  const points=compactComponentLayout(ids,edges)
  return {points,count:Object.keys(points).length}
 })
 expect(result.count).toBe(19)
 const positions=Object.values(result.points) as {x:number;y:number}[]
 expect(new Set(positions.map(p=>p.x+':'+p.y)).size).toBe(19)
 expect(Math.max(...positions.map(p=>p.y))).toBeLessThan(18*175)
 expect(new Set(positions.map(p=>p.x)).size).toBeGreaterThan(2)
})

test('anonymous demo displays only synthetic architecture and never requests protected API',async({page})=>{
 const protectedRequests:string[]=[]
 page.on('request',request=>{
  const path=new URL(request.url()).pathname
  const publicRead=request.method()==='GET' && ['/api/health','/api/auth/mode'].includes(path)
  if(path.startsWith('/api/') && !publicRead)protectedRequests.push(request.url())
 })
 await page.goto('/')
 await expect(page.getByRole('status').filter({hasText:'Демонстрационный режим'})).toBeVisible()
 await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
 await expect(page.getByRole('button',{name:'Демо: портал сотрудников',exact:true})).toBeVisible()
 expect(protectedRequests).toEqual([])
 await expect(page.getByRole('button',{name:'Войти в рабочее пространство'})).toBeVisible()
})

test('frontend exposes its visible build revision and public build metadata',async({page})=>{
 await page.goto('/')
 const badge=page.getByLabel('Версия сборки',{exact:true})
 await expect(badge).toBeVisible()
 await expect(badge).toContainText('Сборка')
 const response=await page.request.get('/build-info.json')
 expect(response.ok()).toBeTruthy()
 const metadata=await response.json() as {revision:string;builtAt:string;application:string}
 expect(metadata.application).toBe('Architecture Hub frontend')
 expect(metadata.revision).toMatch(/^[a-f0-9]{40}$|^unknown$/)
 expect(metadata.builtAt).toMatch(/^[0-9]{4}-/)
 expect(await badge.getAttribute('title')).toContain(metadata.revision)
})


test('flow tool draws an arrow by dragging card handles without selecting endpoints in form',async({page})=>{
  const stamp=String(Date.now())
  const name='Direct flow board '+stamp
  const create=async(path:string,body:Record<string,unknown>)=>{
    const response=await page.request.post('http://127.0.0.1:8001'+path,{data:body})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json()).id as string
  }
  const system=await create('/api/objects',{name,kind:'system'})
  const source=await create('/api/infra',{system_id:system,kind:'vm',name:'Direct source '+stamp})
  const target=await create('/api/infra',{system_id:system,kind:'vm',name:'Direct target '+stamp})
  await page.goto('/')
  await openSystemComponents(page,name)
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await board.getByRole('button',{name:'→ Поток'}).click()
  const sourceHandle=board.locator('.react-flow__node-boardComponent[data-id="'+source+'"] .boardConnectionHandle.source').first()
  const targetHandle=board.locator('.react-flow__node-boardComponent[data-id="'+target+'"] .boardConnectionHandle.target').first()
  await expect(sourceHandle).toBeVisible()
  await expect(targetHandle).toBeVisible()
  const start=await sourceHandle.boundingBox(),end=await targetHandle.boundingBox()
  expect(start).not.toBeNull();expect(end).not.toBeNull()
  // In flow mode the editor must not refit the viewport after the handles
  // have been measured. Previously cards shifted ~160 px before mouse.down.
  await page.waitForTimeout(350)
  const stableStart=await sourceHandle.boundingBox(),stableEnd=await targetHandle.boundingBox()
  expect(stableStart).not.toBeNull();expect(stableEnd).not.toBeNull()
  expect(Math.abs(stableStart!.x-start!.x)).toBeLessThan(2)
  expect(Math.abs(stableEnd!.x-end!.x)).toBeLessThan(2)
  expect(Math.abs(stableStart!.y-start!.y)).toBeLessThan(2)
  expect(Math.abs(stableEnd!.y-end!.y)).toBeLessThan(2)
  await page.mouse.move(start!.x+start!.width/2,start!.y+start!.height/2)
  await page.mouse.down()
  await page.mouse.move(end!.x+end!.width/2,end!.y+end!.height/2,{steps:18})
  await page.mouse.up()
  await expect(board.locator('.react-flow__edge')).toHaveCount(1)
  await expect(board.getByText('Нарисованный поток · черновик')).toBeVisible()
  await expect.poll(async()=> (await (await page.request.get('http://127.0.0.1:8001/api/flows')).json() as Array<{source_id:string;target_id:string}>).some(f=>f.source_id===source&&f.target_id===target)).toBe(false)
  await board.getByRole('button',{name:'Сохранить изменения схемы'}).click()
  await board.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill('Review drag-created directed flow')
  await board.getByRole('button',{name:/Проверить изменения/}).click()
  await page.getByRole('dialog',{name:'Подтверждение изменений'}).getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  await expect.poll(async()=> (await (await page.request.get('http://127.0.0.1:8001/api/flows')).json() as Array<{source_id:string;target_id:string}>).some(f=>f.source_id===source&&f.target_id===target)).toBe(true)
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  await expect(page.locator('.miniArchitecture .react-flow__edge')).toHaveCount(1)
})


test('monitoring tab binds Grafana dashboard to an existing standalone VM',async({page})=>{
  const suffix=String(Date.now())
  const systemResponse=await page.request.post('http://127.0.0.1:8001/api/objects',
    {data:{name:'Monitoring smoke system '+suffix,kind:'system'}})
  expect(systemResponse.status()).toBe(201)
  const systemId=(await systemResponse.json()).id
  const vmName='Independent monitored VM '+suffix
  const vmResponse=await page.request.post('http://127.0.0.1:8001/api/infra',
    {data:{system_id:systemId,name:vmName,kind:'vm'}})
  expect(vmResponse.status()).toBe(201)
  const vmId=(await vmResponse.json()).id
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(systemId)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Карточки',exact:true}).click()
  await page.getByRole('button',{name:'Карточка компонента'}).click()
  const dialog=page.getByRole('dialog',{name:'Карточка компонента '+vmName})
  await dialog.getByRole('tab',{name:'Мониторинг'}).click()
  const panel=dialog.getByRole('region',{name:'Мониторинг объекта'})
  await expect(panel).toContainText('Мониторинг не настроен')
  await panel.getByRole('button',{name:'+ Источник'}).click()
  const sourceForm=panel.getByRole('form',{name:'Новый источник мониторинга'})
  await sourceForm.getByLabel('Название').fill('Grafana smoke '+suffix)
  await sourceForm.getByLabel('Адрес системы').fill('https://grafana.example.org')
  await sourceForm.getByRole('button',{name:'Создать источник'}).click()
  const linkForm=panel.getByRole('form',{name:'Новая привязка мониторинга'})
  await expect(linkForm).toBeVisible()
  await linkForm.getByLabel('URL дашборда').fill('https://grafana.example.org/d/ci?var-vm=test')
  await linkForm.getByLabel('Внешний идентификатор').fill('vm-1')
  await linkForm.getByRole('button',{name:'Сохранить привязку'}).click()
  await expect(panel.getByRole('link',{name:/Открыть дашборд/})).toHaveAttribute('href','https://grafana.example.org/d/ci?var-vm=test')
  const entries=await (await page.request.get('http://127.0.0.1:8001/api/monitoring/links?target_type=component&target_id='+vmId)).json()
  expect(entries.length).toBe(1)
  await dialog.getByRole('button',{name:/Закрыть/}).click()
  await page.getByRole('button',{name:'Карточка компонента'}).click()
  await dialog.getByRole('tab',{name:'Мониторинг'}).click()
  await expect(panel.getByRole('link',{name:/Открыть дашборд/})).toBeVisible()
})
