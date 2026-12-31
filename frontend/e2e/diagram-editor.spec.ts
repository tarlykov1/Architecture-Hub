import {openWorkspace} from './workspaceNavigation'
import {test,expect,type Locator} from '@playwright/test'

async function visibleNetworkHandle(node:Locator) {
  // Grab the visible part of the container header. Independent VMs can overlap its left edge.
  const dragArea=node.locator('.boardNetworkDragArea')
  const handle=await dragArea.evaluate(area=>{
    const box=area.getBoundingClientRect(),y=box.top+box.height/2
    for(let x=box.left+8;x<Math.min(box.right,innerWidth)-8;x+=8){
      if(area.contains(document.elementFromPoint(x,y)))return {x,y}
    }
    return null
  })
  expect(handle).not.toBeNull()
  return handle!
}

// These tests use only the temporary SQLite database started by Browser CI.
test.beforeEach(async ({page})=>{
  await page.addInitScript(()=>{
    sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token')
  })
})

async function seedSystem(page:import('@playwright/test').Page){
  const system=await page.request.post('http://127.0.0.1:8001/api/objects',{
    data:{name:'QA-WORK-Canvas editor '+Date.now(),kind:'system'}
  })
  expect(system.status()).toBe(201)
  const id=(await system.json()).id as string
  for(const name of ['QA-WORK-Editor source','QA-WORK-Editor destination']){
    const component=await page.request.post('http://127.0.0.1:8001/api/infra',{
      data:{system_id:id,name,kind:'vm',description:'Test-only diagram node'}
    })
    expect(component.status()).toBe(201)
  }
  return id
}

test('components expose the real palette even when no system is selected or grouping is enabled',async({page})=>{
  const id=await seedSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  const scope=page.getByRole('combobox',{name:'Система компонентов'})
  await expect(page.getByRole('combobox',{name:'Группировка компонентов'})).toHaveCount(0)
  await scope.selectOption(id)
  await page.getByRole('combobox',{name:'Группировка компонентов'}).selectOption('environment')
  await scope.selectOption('')
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const chooser=page.getByRole('region',{name:'Выбор информационной системы для редактора'})
  await expect(chooser).toBeVisible()
  await chooser.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(id)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor).toBeVisible()
  const tools=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  await expect(tools.getByRole('button',{name:'Курсор / перемещение'})).toBeVisible()
  await expect(tools.getByRole('button',{name:'+ ВМ'})).toBeVisible()
  await expect(tools.getByRole('button',{name:'→ Поток'})).toBeVisible()
  await expect(tools.getByRole('button',{name:'▭ Сеть / контейнер'})).toBeVisible()
  await expect(editor.locator('.react-flow__node .homeNode')).toHaveCount(2)
  await tools.getByRole('button',{name:'→ Поток'}).click()
  await expect(editor.getByRole('button',{name:'Добавить поток'})).toBeVisible()
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  await expect(editor).toHaveCount(0)
})

test('flow editor uses the shared architecture tools without restoring a duplicate flow diagram',async({page})=>{
  const id=await seedSystem(page)
  await page.goto('/flows')
  await expect(page.getByRole('region',{name:'Реестр технических потоков'})).toBeVisible()
  await expect(page.locator('[data-active-graph="flows"]')).toHaveCount(0)
  await page.getByRole('combobox',{name:'Система потоков'}).selectOption(id)
  await page.getByRole('button',{name:'Редактор потоков',exact:true}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor).toBeVisible()
  const tools=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  await expect(tools.getByRole('button',{name:'Курсор / перемещение'})).toBeVisible()
  await expect(tools.getByRole('button',{name:'→ Поток'})).toBeVisible()
  await expect(tools.getByRole('button',{name:'▭ Сеть / контейнер'})).toBeVisible()
  await expect(editor.locator('.react-flow__node .homeNode')).toHaveCount(2)
  await tools.getByRole('button',{name:'▭ Сеть / контейнер'}).click()
  await expect(editor.getByText(/Нажмите или протяните на схеме/)).toBeVisible()
  await page.getByRole('button',{name:'Вернуться в реестр',exact:true}).click()
  await expect(editor).toHaveCount(0)
  await expect(page.getByRole('region',{name:'Реестр технических потоков'})).toBeVisible()
})

test('flow editor keeps the tool rail clear and opens selected properties on the right',async({page})=>{
  const id=await seedSystem(page)
  await page.goto('/flows')
  await page.getByRole('combobox',{name:'Система потоков'}).selectOption(id)
  await page.getByRole('button',{name:'Редактор потоков',exact:true}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const stage=editor.locator('.boardEditorStage')
  const canvas=editor.locator('.boardCanvas')
  const toolbar=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  await expect(stage).toBeVisible()
  await expect(toolbar).toBeVisible()
  await expect(editor.locator('.boardDock')).toHaveCount(0)
  const pane=await canvas.boundingBox(),rail=await toolbar.boundingBox()
  expect(pane&&rail&&rail.x+rail.width<=pane.x+2).toBeTruthy()

  await toolbar.getByRole('button',{name:'→ Поток'}).click()
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await expect(dock).toBeVisible()
  await expect(dock.getByLabel('Откуда')).toBeVisible()
  await expect(dock.getByLabel('Куда',{exact:true})).toBeVisible()
  const canvasBox=await canvas.boundingBox(),dockBox=await dock.boundingBox()
  expect(canvasBox&&dockBox&&canvasBox.x+canvasBox.width<=dockBox.x+2).toBeTruthy()
  await dock.getByRole('button',{name:'Закрыть настройки инструмента'}).click()
  await expect(dock).toHaveCount(0)
})

test('flow tool selects endpoints on canvas and opens its settings without a horizontal form',async({page})=>{
  const id=await seedSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(id)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const toolbar=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  await toolbar.getByRole('button',{name:'→ Поток'}).click()
  const source=editor.locator('.react-flow__node').filter({hasText:'QA-WORK-Editor source'})
  const target=editor.locator('.react-flow__node').filter({hasText:'QA-WORK-Editor destination'})
  await source.click()
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await expect(dock.getByLabel('Откуда')).not.toHaveValue('')
  await target.click()
  await expect(dock.getByLabel('Откуда',{exact:true})).toHaveCount(0)
  await expect(dock.getByLabel('Куда',{exact:true})).toHaveCount(0)
  await expect(dock.getByLabel('Получатель выбранного потока',{exact:true})).not.toHaveValue('')
  // A second card click stages the directed arrow immediately; properties can be
  // edited independently, instead of requiring a separate "add" form action.
  await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
  const drafted=dock.getByRole('region',{name:'Параметры нарисованного потока'})
  await expect(drafted).toBeVisible()
  await expect(dock.getByRole('heading',{name:'Выбранный поток',exact:true})).toBeVisible()
  for(const label of ['Протокол','Порт','Защита'])await expect(dock.getByLabel(label,{exact:true})).toHaveCount(1)
  await drafted.getByLabel('Порт').fill('443')
  const selectedId=await dock.getByLabel('Выбрать поток на схеме').inputValue()
  expect(selectedId).not.toBe('')
  await dock.getByRole('button',{name:'Новый поток',exact:true}).click()
  await expect(dock.getByRole('heading',{name:'Новый поток',exact:true})).toBeVisible()
  await expect(dock.getByLabel('Откуда',{exact:true})).toHaveValue('')
  await expect(dock.getByLabel('Куда',{exact:true})).toHaveValue('')
  await expect(dock.getByLabel('Порт',{exact:true})).toHaveValue('')
  await dock.getByLabel('Выбрать поток на схеме').selectOption(selectedId)
  await expect(drafted.getByLabel('Порт')).toHaveValue('443')
  await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
  await expect(dock.getByRole('button',{name:/Проверить изменения/})).toBeVisible()
  await expect(editor.locator('.boardInspectorBackdrop')).toHaveCount(0)
})

test('component properties open in a non-modal right dock without hiding the diagram',async({page})=>{
  const id=await seedSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(id)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await editor.locator('.react-flow__node').filter({hasText:'QA-WORK-Editor source'}).click()
  const dialog=editor.getByRole('dialog',{name:/Паспорт компонента QA-WORK-Editor source/})
  await expect(dialog).toBeVisible()
  await expect(editor.locator('.boardInspectorBackdrop')).toHaveCount(0)
  await expect(editor.locator('.boardCanvas')).toBeVisible()
  await dialog.getByRole('button',{name:'Закрыть паспорт'}).click()
  await expect(editor.locator('.boardDock')).toHaveCount(0)
})


test('tool labels are visible; dragging creates a container and cancelling removes it',async({page})=>{
  const systemId=await seedSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const tools=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  for(const label of ['Выбрать','Добавить ВМ','Поток','Контейнер','Вписать','Сохранить','История']){
    await expect(tools.getByText(label,{exact:true})).toBeVisible()
  }
  await tools.getByRole('button',{name:'▭ Сеть / контейнер'}).click()
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await dock.getByRole('textbox',{name:'Название сети'}).fill('Drawn network container')
  const overlay=editor.getByRole('region',{name:'Поле рисования контейнера'})
  const box=await overlay.boundingBox()
  expect(box).not.toBeNull()
  const start={x:box!.x+145,y:box!.y+125},end={x:start.x+240,y:start.y+195}
  await page.mouse.move(start.x,start.y)
  await page.mouse.down()
  await page.mouse.move(end.x,end.y,{steps:6})
  await expect(editor.locator('.boardNetworkPreview')).toBeVisible()
  await page.mouse.up()
  await expect(editor.locator('.react-flow__node').filter({hasText:'Drawn network container'})).toBeVisible()
  await expect(editor.getByRole('button',{name:'Отменить черновик'})).toBeVisible()
  await editor.getByRole('button',{name:'Отменить черновик'}).click()
  await expect(editor.locator('.react-flow__node').filter({hasText:'Drawn network container'})).toHaveCount(0)
})

test('staged VM remains visible and can be reviewed, then removed by cancelling draft',async({page})=>{
  const id=await seedSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(id)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await editor.getByRole('toolbar',{name:'Инструменты архитектуры'}).getByRole('button',{name:'+ ВМ'}).click()
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await dock.getByRole('textbox',{name:'Имя ВМ'}).fill('Staged VM draft')
  await dock.getByRole('button',{name:'Разместить на схеме'}).click()
  await expect(editor.locator('.react-flow__node').filter({hasText:'Staged VM draft'})).toHaveCount(1)
  await expect(editor.getByRole('button',{name:'Проверить изменения (1)'})).toBeVisible()
  await editor.getByRole('button',{name:'Отменить черновик'}).click()
  await expect(editor.locator('.react-flow__node').filter({hasText:'Staged VM draft'})).toHaveCount(0)
  await expect(editor.locator('.boardDock')).toHaveCount(0)
})

test('dragged VM saves its own coordinates and never mutates flows or NICs',async({page})=>{
  const id=await seedSystem(page)
  const api='http://127.0.0.1:8001'
  const inventory=await (await page.request.get(api+'/api/infra')).json() as Array<{id:string;system_id:string;name:string}>
  const vm=inventory.find(item=>item.system_id===id&&item.name==='QA-WORK-Editor source')
  expect(vm).toBeTruthy()
  const destination=inventory.find(item=>item.system_id===id&&item.name==='QA-WORK-Editor destination')
  expect(destination).toBeTruthy()
  // Nonempty controls: a saved VM move must preserve an actual technical flow
  // and an existing NIC, not merely compare two empty collections.
  const flowCreated=await page.request.post(api+'/api/flows',{data:{
    source_id:vm!.id,target_id:destination!.id,name:'QA-WORK-VM-drag-preserved-flow'
  }})
  expect(flowCreated.status()).toBe(201)
  const nicCreated=await page.request.post(api+'/api/network-interfaces',{data:{
    item_id:vm!.id,name:'eth0',ip_address:''
  }})
  expect(nicCreated.status()).toBe(201)
  const vmIds=new Set(inventory.filter(item=>item.system_id===id).map(item=>item.id))
  const scopedFlows=async()=>{
    const all=await (await page.request.get(api+'/api/flows')).json() as Array<{source_id:string;target_id:string}>
    return all.filter(flow=>vmIds.has(flow.source_id)||vmIds.has(flow.target_id))
  }
  const scopedInterfaces=async()=>{
    const all=await (await page.request.get(api+'/api/network-interfaces')).json() as Array<{item_id:string}>
    return all.filter(nic=>vmIds.has(nic.item_id))
  }
  const beforeFlows=await scopedFlows(),beforeNICs=await scopedInterfaces()

  await page.goto('/components')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(id)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const tools=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  const source=editor.locator('.react-flow__node-boardComponent[data-id="'+vm!.id+'"]')
  await expect(editor).toHaveAttribute('aria-busy','false')
  await expect(source).toBeVisible()
  const modelPosition=()=>source.evaluate(node=>{const matrix=new DOMMatrix((node as HTMLElement).style.transform);return {x:matrix.m41,y:matrix.m42}})
  // Wait for the initial fit to settle and start the drag on the exact VM,
  // not on the pane at a stale screen coordinate.
  await expect.poll(async()=>{
    const before=await source.boundingBox();await page.waitForTimeout(120);const after=await source.boundingBox()
    return Boolean(before&&after&&Math.abs(before.x-after.x)+Math.abs(before.y-after.y)<1)
  }).toBe(true)
  const modelBefore=await modelPosition()
  const bounds=await source.boundingBox()
  expect(bounds).not.toBeNull()
  const start={x:bounds!.x+bounds!.width/2,y:bounds!.y+24}
  await page.mouse.move(start.x,start.y)
  await expect.poll(()=>page.evaluate(({x,y,id})=>document.elementFromPoint(x,y)?.closest('.react-flow__node')?.getAttribute('data-id')===id,{...start,id:vm!.id})).toBe(true)
  await page.mouse.down()
  await page.mouse.move(start.x+115,start.y+90,{steps:12})
  await page.mouse.up()
  // A camera pan can change screen coordinates without moving this VM.
  // Require changed model geometry, not only a client bounding box.
  await expect.poll(async()=>{
    const now=await modelPosition()
    return Math.hypot(now.x-modelBefore.x,now.y-modelBefore.y) > 30
  }).toBe(true)
  const moved=await modelPosition()
  await expect(tools.getByRole('button',{name:'Сохранить расположение'})).toBeEnabled()
  await tools.getByRole('button',{name:'Сохранить расположение'}).click()
  await expect(editor.getByText('Расположение схемы сохранено.',{exact:false})).toBeVisible()

  const layoutResponse=await page.request.get(api+'/api/board/layout/'+id)
  expect(layoutResponse.ok()).toBeTruthy()
  const layout=await layoutResponse.json() as {positions:Record<string,{x:number;y:number}>}
  expect(layout.positions[vm!.id]).toBeDefined()
  const saved={...layout.positions[vm!.id]}
  expect(Number.isFinite(saved.x)&&Number.isFinite(saved.y)).toBe(true)
  expect(saved.x).toBeCloseTo(moved.x,0)
  expect(saved.y).toBeCloseTo(moved.y,0)
  expect(await scopedFlows()).toEqual(beforeFlows)
  expect(await scopedInterfaces()).toEqual(beforeNICs)

  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const reopened=page.getByRole('region',{name:'Редактор архитектурной схемы'})
    .locator('.react-flow__node-boardComponent').filter({hasText:'QA-WORK-Editor source'})
  await expect(reopened).toBeVisible()
  
  await expect.poll(async()=>{
    const transform=await reopened.evaluate(node=>(node as HTMLElement).style.transform)
    const matches=transform.match(/translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/)
    return Boolean(matches&&Math.abs(Number(matches[1])-saved.x)<2&&Math.abs(Number(matches[2])-saved.y)<2)
  }).toBe(true)
  expect(await scopedFlows()).toEqual(beforeFlows)
  expect(await scopedInterfaces()).toEqual(beforeNICs)
})

test('hydration blocks VM drag until saved geometry is available',async({page})=>{
  const id=await seedSystem(page),api='http://127.0.0.1:8001/api'
  const items=(await (await page.request.get(api+'/infra')).json() as Array<{id:string;system_id:string;name:string}>).filter(item=>item.system_id===id)
  const a=items.find(item=>item.name==='QA-WORK-Editor source')!, b=items.find(item=>item.id!==a.id)!
  const url=api+'/board/layout/'+id
  expect((await page.request.put(url,{data:{positions:{[a.id]:{x:100,y:100},[b.id]:{x:500,y:100}}}})).ok()).toBeTruthy()
  let unlock!:()=>void
  const held=new Promise<void>(resolve=>{unlock=resolve})
  await page.route('**/api/board/layout/'+id,async route=>{if(route.request().method()==='GET')await held;return route.continue()})
  await page.goto('/components')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(id)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const vm=editor.locator('.react-flow__node[data-id="'+a.id+'"]')
  const save=editor.getByRole('button',{name:'Сохранить расположение'})
  const model=()=>vm.evaluate(node=>(node as HTMLElement).style.transform)
  await expect(editor).toHaveAttribute('aria-busy','true')
  await expect(vm).toBeVisible()
  const initial=await model()
  await expect.poll(async()=>{const before=await vm.boundingBox();await page.waitForTimeout(100);const after=await vm.boundingBox();return Boolean(before&&after&&Math.abs(before.x-after.x)+Math.abs(before.y-after.y)<1)}).toBe(true)
  const box=(await vm.boundingBox())!, x=box.x+box.width/2,y=box.y+24
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+115,y+90,{steps:12});await page.mouse.up()
  // In the old build this changes temporary VM geometry; the late GET then
  // overwrites the move. Early movement must not be accepted as saved layout.
  expect(await model()).toBe(initial)
  await expect(save).toBeDisabled()
  // A stationary pointer tap started on the VM still opens its passport
  // even when a late layout changes its screen position before pointer-up.
  const tapBox=(await vm.boundingBox())!,tap={x:tapBox.x+tapBox.width/2,y:tapBox.y+24}
  await page.mouse.move(tap.x,tap.y)
  await expect.poll(()=>page.evaluate(({x,y,id})=>document.elementFromPoint(x,y)?.closest('.react-flow__node')?.getAttribute('data-id')===id,{...tap,id:a.id})).toBe(true)
  await page.mouse.down()
  unlock()
  await expect(editor).toHaveAttribute('aria-busy','false')
  await expect.poll(model).toBe('translate(100px, 100px)')
  await page.mouse.up()
  await expect(editor.getByRole('dialog',{name:'Паспорт компонента '+a.name})).toBeVisible()
  await expect(save).toBeDisabled()
  const stored=await (await page.request.get(url)).json()
  expect(stored.positions[a.id]).toMatchObject({x:100,y:100})
})

test('closing KIS passport editor keeps the selected system card open',async({page})=>{
  const systemId=await seedSystem(page)
  const objects=await (await page.request.get('http://127.0.0.1:8001/api/objects')).json()
  const system=objects.find((item:{id:string})=>item.id===systemId)
  expect(system).toBeTruthy()
  await page.goto('/')
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Системы',exact:true}).click()
  await page.getByRole('button',{name:system.name,exact:true}).click()
  const card=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(card).toBeVisible()
  await card.getByRole('button',{name:'Редактировать паспорт КИС'}).click()
  const editor=page.getByRole('dialog',{name:'Редактор паспорта КИС'})
  await expect(editor).toBeVisible()
  await editor.getByRole('button',{name:'Закрыть'}).click()
  await expect(editor).toHaveCount(0)
  await expect(card).toBeVisible()
  await expect(card.getByRole('heading',{name:system.name})).toBeVisible()
})


test('network tool marks the required name and returns from history to the editor',async({page})=>{
  const systemId=await seedSystem(page)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await editor.getByRole('toolbar',{name:'Инструменты архитектуры'}).getByRole('button',{name:'▭ Сеть / контейнер'}).click()
  const field=editor.getByRole('textbox',{name:/Название сети/})
  await expect(field).toHaveAttribute('aria-required','true')
  await expect(editor.getByText(/Укажите название/)).toBeVisible()
  const layer=editor.getByRole('region',{name:'Поле рисования контейнера'})
  const box=await layer.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x+180,box!.y+130)
  await page.mouse.down()
  await page.mouse.move(box!.x+450,box!.y+320,{steps:5})
  await page.mouse.up()
  await expect(editor.getByText(/Контейнер не создан/)).toBeVisible()
  await expect(field).toBeFocused()
  await editor.getByRole('toolbar').getByRole('button',{name:'История изменений'}).click()
  await expect(editor.getByRole('dialog',{name:'Журнал изменений архитектуры'})).toBeVisible()
  await editor.getByRole('button',{name:'Вернуться к редактированию'}).click()
  await expect(editor.getByRole('dialog',{name:'Журнал изменений архитектуры'})).toHaveCount(0)
  await expect(editor.getByRole('toolbar',{name:'Инструменты архитектуры'})).toBeVisible()
})

test('an existing VRF is draggable and its saved geometry is audited',async({page})=>{
  const systemId=await seedSystem(page)
  const components=await page.request.get('http://127.0.0.1:8001/api/infra')
  expect(components.ok()).toBeTruthy()
  const vm=(await components.json()).find((item:{system_id:string})=>item.system_id===systemId)
  expect(vm).toBeTruthy()
  const network=await page.request.post('http://127.0.0.1:8001/api/networks',{
    data:{name:'Movable VRF '+Date.now(),kind:'vrf'}
  })
  expect(network.status()).toBe(201)
  const id=(await network.json()).id as string
  const nic=await page.request.post('http://127.0.0.1:8001/api/network-interfaces',{
    data:{item_id:vm.id,name:'eth0',vrf_id:id}
  })
  expect(nic.status()).toBe(201)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor).toHaveAttribute('aria-busy','false')
  const node=editor.locator('.react-flow__node').filter({hasText:'Movable VRF'})
  await expect(node).toBeVisible()
  const original=await node.boundingBox()
  expect(original).not.toBeNull()
  const {x,y}=await visibleNetworkHandle(node)
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+100,y+80,{steps:8})
  await page.mouse.up()
  const moved=await node.boundingBox()
  expect(moved).not.toBeNull()
  expect(Math.abs(moved!.x-original!.x)+Math.abs(moved!.y-original!.y)).toBeGreaterThan(5)
  const grouping=page.getByRole('dialog',{name:'Подтверждение вложенности'})
  if(await grouping.isVisible())await grouping.getByRole('button',{name:'Подтвердить связь'}).click()
  const save=editor.getByRole('button',{name:'Сохранить расположение'})
  await expect(save).toBeEnabled()
  await save.click()
  await expect(editor.getByRole('status')).toContainText('Расположение схемы сохранено.')
  const response=await page.request.get('http://127.0.0.1:8001/api/board/layout/'+systemId)
  expect(response.ok()).toBeTruthy()
  const geometry=(await response.json()).positions['network:'+id]
  expect(geometry).toBeTruthy()
  expect(geometry.width).toBeGreaterThanOrEqual(140)
  expect(geometry.height).toBeGreaterThanOrEqual(90)
  await editor.getByRole('toolbar').getByRole('button',{name:'История изменений'}).click()
  await expect(editor.getByRole('dialog',{name:'Журнал изменений архитектуры'})).toContainText('Сохранено оформление схемы')
})


test('topology component inspector opens the same editable passport as Components', async({page})=>{
  const systemId=await seedSystem(page)
  const infra=await page.request.get('http://127.0.0.1:8001/api/infra')
  expect(infra.ok()).toBeTruthy()
  const component=(await infra.json()).find((item:{system_id:string})=>item.system_id===systemId)
  expect(component).toBeTruthy()
  await page.goto('/topology?component='+component.id)
  const sidebar=page.getByRole('complementary',{name:'Выбранный объект топологии'})
  await expect(sidebar).toBeVisible()
  await expect(sidebar.getByRole('button',{name:'Редактировать паспорт'})).toBeVisible()
  await sidebar.getByRole('button',{name:'Редактировать паспорт'}).click()
  const passport=page.getByRole('dialog',{name:'Карточка компонента '+component.name})
  await expect(passport).toBeVisible()
  await expect(passport.getByRole('textbox',{name:'Название',exact:true})).toHaveValue(component.name)
  await expect(passport.getByRole('button',{name:'Сохранить',exact:true})).toBeVisible()
  await passport.getByRole('button',{name:'Отмена'}).click()
  await expect(passport.getByRole('button',{name:'Редактировать паспорт'})).toBeVisible()
})


test('moving a VRF drags nested VLAN and independent VM while preserving network membership',async({page})=>{
  const systemId=await seedSystem(page)
  const timestamp=String(Date.now())
  const vrfRes=await page.request.post('http://127.0.0.1:8001/api/networks',{data:{name:'VRF-PROD-'+timestamp,kind:'vrf'}})
  expect(vrfRes.status()).toBe(201)
  const vlanRes=await page.request.post('http://127.0.0.1:8001/api/networks',{data:{name:'VLAN-100-'+timestamp,kind:'vlan'}})
  expect(vlanRes.status()).toBe(201)
  const vrf=(await vrfRes.json()).id as string
  const vlan=(await vlanRes.json()).id as string
  const vmRes=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{
    system_id:systemId,kind:'vm',name:'Standalone nested VM '+timestamp
  }})
  expect(vmRes.status()).toBe(201)
  const vm=(await vmRes.json()).id as string
  const start={
    ['network:'+vrf]:{x:40,y:45,width:960,height:650},
    ['network:'+vlan]:{x:85,y:130,width:475,height:350,parent_id:'network:'+vrf},
    [vm]:{x:135,y:185,parent_id:'network:'+vlan}
  }
  const layout=await page.request.put('http://127.0.0.1:8001/api/board/layout/'+systemId,{data:{positions:start}})
  expect(layout.ok(),await layout.text()).toBeTruthy()
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(systemId)
  await expect(page.locator('.miniArchitecture .react-flow__node[data-id="network:'+vrf+'"]')).toBeVisible()
  await expect(page.locator('.miniArchitecture .react-flow__node[data-id="network:'+vlan+'"]')).toBeVisible()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(board).toHaveAttribute('aria-busy','false')
  const root=board.locator('.react-flow__node[data-id="network:'+vrf+'"]')
  const child=board.locator('.react-flow__node[data-id="network:'+vlan+'"]')
  const member=board.locator('.react-flow__node[data-id="'+vm+'"]')
  await expect(root).toBeVisible()
  await expect(child).toBeVisible()
  await expect(member).toBeVisible()
  const {x,y}=await visibleNetworkHandle(root)
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+120,y+75,{steps:12})
  await page.mouse.up()
  // Depending on surrounding zones the moved VRF may require a new parent
  // confirmation. Either outcome is valid, but it must not block saving.
  const groupPrompt=page.getByRole('dialog',{name:'Подтверждение вложенности'})
  if(await groupPrompt.isVisible())await groupPrompt.getByRole('button',{name:'Подтвердить связь'}).click()
  const save=board.getByRole('button',{name:'Сохранить расположение'})
  await expect(save).toBeEnabled()
  const layoutUrl='http://127.0.0.1:8001/api/board/layout/'+systemId
  const [saveResponse]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname===new URL(layoutUrl).pathname),
    save.click(),
  ])
  expect(saveResponse.ok(),await saveResponse.text()).toBeTruthy()
  const response=await page.request.get(layoutUrl)
  expect(response.ok()).toBeTruthy()
  const saved=(await response.json()).positions as Record<string,{x:number;y:number;width?:number;height?:number}>
  const deltaX=saved['network:'+vrf].x-start['network:'+vrf].x
  const deltaY=saved['network:'+vrf].y-start['network:'+vrf].y
  expect(Math.abs(deltaX)+Math.abs(deltaY)).toBeGreaterThan(5)
  expect(saved['network:'+vlan].x).toBeCloseTo(start['network:'+vlan].x+deltaX,1)
  expect(saved['network:'+vlan].y).toBeCloseTo(start['network:'+vlan].y+deltaY,1)
  expect(saved[vm].x).toBeCloseTo(start[vm].x+deltaX,1)
  expect(saved[vm].y).toBeCloseTo(start[vm].y+deltaY,1)
  const interfaces=(await (await page.request.get('http://127.0.0.1:8001/api/network-interfaces')).json()) as Array<{item_id:string}>
  expect(interfaces.filter(n=>n.item_id===vm)).toEqual([])
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  await expect(page.locator('.miniArchitecture .react-flow__node[data-id="network:'+vrf+'"]')).toBeVisible()
  await expect(page.locator('.miniArchitecture .react-flow__node[data-id="network:'+vlan+'"]')).toBeVisible()
})

test('creating a VRF inside an existing VRF is rejected before being staged',async({page})=>{
  const systemId=await seedSystem(page)
  const id=(await (await page.request.post('http://127.0.0.1:8001/api/networks',{
    data:{name:'Parent VRF '+Date.now(),kind:'vrf'}
  })).json()).id as string
  await page.request.put('http://127.0.0.1:8001/api/board/layout/'+systemId,{
    data:{positions:{['network:'+id]:{x:70,y:70,width:1100,height:800}}}
  })
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(board.locator('.react-flow__node[data-id="network:'+id+'"]')).toBeVisible()
  await board.getByRole('toolbar',{name:'Инструменты архитектуры'}).getByRole('button',{name:'▭ Сеть / контейнер'}).click()
  const dock=board.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await dock.getByRole('textbox',{name:/Название сети/}).fill('Invalid nested VRF')
  await dock.getByRole('combobox',{name:'Тип'}).selectOption('vrf')
  const overlay=board.getByRole('region',{name:'Поле рисования контейнера'})
  const root=board.locator('.react-flow__node[data-id="network:'+id+'"]')
  const bounds=await root.boundingBox()
  expect(bounds).not.toBeNull()
  const px=bounds!.x+bounds!.width/2,py=bounds!.y+bounds!.height/2
  await page.mouse.move(px,py)
  await page.mouse.down()
  await page.mouse.up()
  await expect(board.getByText(/VRF нельзя создавать внутри другой VRF/)).toBeVisible()
  await expect(board.locator('.react-flow__node').filter({hasText:'Invalid nested VRF'})).toHaveCount(0)
})


test('dragging VLAN into and out of VRF requires confirmation and resizing zone with mouse persists',async({page})=>{
  const systemId=await seedSystem(page)
  const suffix=String(Date.now())
  const makeNetwork=async(kind:'vrf'|'vlan')=>{
    const response=await page.request.post('http://127.0.0.1:8001/api/networks',{
      data:{name:'Nested test '+kind+' '+suffix,kind}
    })
    expect(response.status()).toBe(201)
    return (await response.json()).id as string
  }
  const vrf=await makeNetwork('vrf'),vlan=await makeNetwork('vlan')
  const positions={
    ['network:'+vrf]:{x:180,y:95,width:760,height:540},
    ['network:'+vlan]:{x:1010,y:180,width:240,height:190}
  }
  const seeded=await page.request.put('http://127.0.0.1:8001/api/board/layout/'+systemId,{data:{positions}})
  expect(seeded.ok(),await seeded.text()).toBeTruthy()
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(board).toHaveAttribute('aria-busy','false')
  const parent=board.locator('.react-flow__node[data-id="network:'+vrf+'"]')
  const child=board.locator('.react-flow__node[data-id="network:'+vlan+'"]')
  await expect(parent).toBeVisible()
  await expect(child).toBeVisible()
  const vrfBox=await parent.boundingBox(),original=await child.boundingBox()
  expect(vrfBox).not.toBeNull();expect(original).not.toBeNull()
  const from={x:original!.x+30,y:original!.y+18}
  const into={x:vrfBox!.x+vrfBox!.width*.24,y:vrfBox!.y+vrfBox!.height*.24}
  await page.mouse.move(from.x,from.y)
  await page.mouse.down()
  await page.mouse.move(into.x,into.y,{steps:20})
  await page.mouse.up()
  const prompt=page.getByRole('dialog',{name:'Подтверждение вложенности'})
  await expect(prompt).toBeVisible()
  await expect(prompt).toContainText('Добавить объект в группу?')
  await prompt.getByRole('button',{name:'Подтвердить связь'}).click()
  await board.getByRole('button',{name:'Сохранить расположение'}).click()
  const read=async()=> (await (await page.request.get('http://127.0.0.1:8001/api/board/layout/'+systemId)).json()).positions as Record<string,{x:number;y:number;width?:number;height?:number;parent_id?:string}>
  await expect.poll(async()=>(await read())['network:'+vlan]?.parent_id).toBe('network:'+vrf)

  const next=await child.boundingBox()
  expect(next).not.toBeNull()
  await page.mouse.move(next!.x+30,next!.y+18)
  await page.mouse.down()
  await page.mouse.move(from.x,from.y,{steps:20})
  await page.mouse.up()
  await expect(prompt).toBeVisible()
  await expect(prompt).toContainText('Вывести объект из группы?')
  await prompt.getByRole('button',{name:'Подтвердить связь'}).click()
  await board.getByRole('button',{name:'Сохранить расположение'}).click()
  await expect.poll(async()=>(await read())['network:'+vlan]?.parent_id||null).toBe(null)

  await board.getByRole('button',{name:'Показать всё'}).click()
  const grips=parent.locator('.react-flow__resize-control.handle')
  await expect(grips.first()).toBeVisible()
  const before=(await read())['network:'+vrf]!.width!
  await expect.poll(async()=>grips.last().evaluate(handle=>{
    const box=handle.getBoundingClientRect()
    return handle.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
  })).toBe(true)
  await grips.last().click({trial:true})
  const grip=await grips.last().boundingBox()
  expect(grip).not.toBeNull()
  await page.mouse.move(grip!.x+grip!.width/2,grip!.y+grip!.height/2)
  await page.mouse.down()
  await page.mouse.move(grip!.x+grip!.width/2+60,grip!.y+grip!.height/2+45,{steps:12})
  await page.mouse.up()
  await board.getByRole('button',{name:'Сохранить расположение'}).click()
  await expect(board.getByRole('status')).toContainText('Расположение схемы сохранено.')
  const after=(await read())['network:'+vrf]!.width!
  expect(Math.abs(after-before)).toBeGreaterThan(10)
})


test('placing VM inside VLAN requests confirmation and optional NIC is saved only after review',async({page})=>{
  const systemId=await seedSystem(page)
  const vlanRes=await page.request.post('http://127.0.0.1:8001/api/networks',{
    data:{name:'VM placement VLAN '+Date.now(),kind:'vlan'}
  })
  expect(vlanRes.status()).toBe(201)
  const vlan=(await vlanRes.json()).id as string
  const seeded=await page.request.put('http://127.0.0.1:8001/api/board/layout/'+systemId,{
    data:{positions:{['network:'+vlan]:{x:180,y:120,width:800,height:620}}}
  })
  expect(seeded.ok()).toBeTruthy()
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const rect=board.locator('.react-flow__node[data-id="network:'+vlan+'"]')
  await expect(rect).toBeVisible()
  await board.getByRole('toolbar',{name:'Инструменты архитектуры'}).getByRole('button',{name:'+ ВМ'}).click()
  await board.getByRole('textbox',{name:'Имя ВМ'}).fill('VM nested '+Date.now())
  const name=await board.getByRole('textbox',{name:'Имя ВМ'}).inputValue()
  const bounds=await rect.boundingBox()
  expect(bounds).not.toBeNull()
  await page.mouse.click(bounds!.x+bounds!.width*.64,bounds!.y+bounds!.height*.62)
  const confirm=page.getByRole('dialog',{name:'Подтверждение вложенности'})
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText('Добавить объект в группу')
  await confirm.getByRole('combobox',{name:/Техническая привязка интерфейса к VLAN/}).selectOption('new')
  await confirm.getByRole('textbox',{name:'Имя нового интерфейса'}).fill('eth0')
  await confirm.getByRole('button',{name:'Подтвердить связь'}).click()
  const infraBefore=(await (await page.request.get('http://127.0.0.1:8001/api/infra')).json()) as Array<{id:string;name:string}>
  expect(infraBefore.some(v=>v.name===name)).toBe(false)
  await board.getByRole('button',{name:'Сохранить изменения схемы'}).click()
  await board.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill('Confirm VM nested into VLAN with explicit NIC')
  await board.getByRole('button',{name:/Проверить изменения/}).click()
  await page.getByRole('dialog',{name:'Подтверждение изменений архитектуры'}).getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  const infra=(await (await page.request.get('http://127.0.0.1:8001/api/infra')).json()) as Array<{id:string;name:string}>
  const vm=infra.find(v=>v.name===name)
  expect(vm).toBeTruthy()
  const interfaces=(await (await page.request.get('http://127.0.0.1:8001/api/network-interfaces')).json()) as Array<{item_id:string;name:string;vlan_id:string|null}>
  expect(interfaces.some(n=>n.item_id===vm!.id&&n.name==='eth0'&&n.vlan_id===vlan)).toBe(true)
  const positions=(await (await page.request.get('http://127.0.0.1:8001/api/board/layout/'+systemId)).json()).positions as Record<string,{parent_id?:string}>
  expect(positions[vm!.id]?.parent_id).toBe('network:'+vlan)
  await board.getByRole('toolbar').getByRole('button',{name:'История изменений'}).click()
  const history=board.getByRole('dialog',{name:'Журнал изменений архитектуры'})
  const event=history.locator('ol > li').filter({hasText:'Confirm VM nested into VLAN with explicit NIC'})
  await expect(event).toHaveCount(1)
  await event.getByText('Посмотреть состав').click()
  await expect(event.locator('pre')).toContainText('"action": "create_vm"')
  await expect(event.locator('pre')).toContainText('"action": "create_interface"')
  await expect(event.locator('pre')).toContainText('"action": "update_layout"')
  const auditIds=(await event.getByText(/^Записи аудита:/).innerText()).match(/[0-9a-f-]{36}/g)
  expect(auditIds).toHaveLength(2)
  const native=await (await page.request.get('http://127.0.0.1:8001/api/board/audit?system_id='+systemId)).json() as Array<{id:string}>
  expect(native.filter(row=>auditIds!.includes(row.id))).toHaveLength(2)
})


test('saved flow edits are reviewed from VM passport and survive reloading the diagram',async({page})=>{
  const systemId=await seedSystem(page)
  const infra=(await (await page.request.get('http://127.0.0.1:8001/api/infra')).json())
    .filter((v:{system_id:string})=>v.system_id===systemId) as Array<{id:string;name:string}>
  const source=infra.find(v=>v.name==='QA-WORK-Editor source')!,target=infra.find(v=>v.name==='QA-WORK-Editor destination')!
  const created=await page.request.post('http://127.0.0.1:8001/api/flows',{data:{
    source_id:source.id,target_id:target.id,name:'HR data batch',protocol:'TCP',
    port:'443',security:'unknown',data_description:'Employee identifier',schedule:'daily',verification:'draft'
  }})
  expect(created.status()).toBe(201)
  const flowId=(await created.json()).id as string
  const layoutUrl='http://127.0.0.1:8001/api/board/layout/'+systemId
  const manual={source_handle:'out-bottom-2',target_handle:'in-top-2'}
  const layout=await page.request.put(layoutUrl,{data:{
    positions:{[source.id]:{x:60,y:60},[target.id]:{x:440,y:60}},
    flow_anchors:{[flowId]:manual},
  }})
  expect(layout.ok(),await layout.text()).toBe(true)
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor).toHaveAttribute('aria-busy','false')
  await editor.locator('.react-flow__node[data-id="'+source.id+'"]').click()
  const inspector=editor.getByRole('dialog',{name:'Паспорт компонента QA-WORK-Editor source'})
  await expect(inspector.getByRole('button',{name:'Открыть параметры потока'})).toBeVisible()
  await inspector.getByRole('button',{name:'Открыть параметры потока'}).click()
  const savedEditor=editor.getByRole('form',{name:'Редактирование существующего потока'})
  await expect(savedEditor).toBeVisible()
  await expect(savedEditor.getByRole('textbox',{name:'Название потока'})).toHaveValue('HR data batch')
  await savedEditor.getByRole('textbox',{name:'Название потока'}).fill('HR data verified')
  await savedEditor.getByRole('textbox',{name:'Протокол'}).fill('HTTPS')
  await savedEditor.getByRole('textbox',{name:'Порт'}).fill('8443')
  await savedEditor.getByRole('textbox',{name:'Защита'}).fill('TLS')
  await savedEditor.getByRole('textbox',{name:'Описание данных'}).fill('Employee identifier and workplace')
  await savedEditor.getByRole('textbox',{name:'Периодичность'}).fill('hourly')
  await savedEditor.getByRole('combobox',{name:'Достоверность'}).selectOption('verified')
  await savedEditor.getByRole('button',{name:'Добавить изменение в черновик'}).click()
  await expect(editor.getByRole('button',{name:'Проверить изменения (1)'})).toBeVisible()
  const notSaved=(await (await page.request.get('http://127.0.0.1:8001/api/flows')).json()).find((x:{id:string})=>x.id===flowId)
  expect(notSaved.port).toBe('443')
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await dock.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill('Confirmed technical flow attributes')
  await dock.getByRole('button',{name:'Проверить изменения (1)'}).click()
  const review=editor.getByRole('dialog',{name:'Подтверждение изменений архитектуры'})
  await expect(review).toContainText('Изменение потока: HR data verified')
  await expect(review).toContainText('Порт: 443 → 8443')
  await expect(review).toContainText('Протокол: TCP → HTTPS')
  await review.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  await expect(review).toHaveCount(0)
  const updated=(await (await page.request.get('http://127.0.0.1:8001/api/flows')).json()).find((x:{id:string})=>x.id===flowId)
  expect(updated).toMatchObject({name:'HR data verified',protocol:'HTTPS',port:'8443',
    security:'TLS',data_description:'Employee identifier and workplace',schedule:'hourly',verification:'verified'})
  expect((await (await page.request.get(layoutUrl)).json()).flow_anchors[flowId]).toEqual(manual)
  await page.reload()
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  // On reload the application may remember the chosen IS and open the editor directly.
  const chooser=page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'})
  if(await chooser.isVisible())await chooser.selectOption(systemId)
  const refreshed=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(refreshed).toHaveAttribute('aria-busy','false')
  await refreshed.locator('.react-flow__node[data-id="'+source.id+'"]').click()
  await refreshed.getByRole('dialog',{name:'Паспорт компонента QA-WORK-Editor source'}).getByRole('button',{name:'Открыть параметры потока'}).click()
  await expect(refreshed.getByRole('form',{name:'Редактирование существующего потока'}).getByRole('textbox',{name:'Порт'})).toHaveValue('8443')
})

test('reconnecting one grouped flow preserves its sibling, labels and audit identity',async({page})=>{
  const api='http://127.0.0.1:8001/api'
  const systemId=await seedSystem(page)
  const infra=(await (await page.request.get(api+'/infra')).json())
    .filter((v:{system_id:string})=>v.system_id===systemId) as Array<{id:string;name:string}>
  const source=infra.find(v=>v.name==='QA-WORK-Editor source')!,target=infra.find(v=>v.name==='QA-WORK-Editor destination')!
  const thirdResponse=await page.request.post(api+'/infra',{data:{system_id:systemId,kind:'vm',name:'QA-WORK-Alternate destination'}})
  expect(thirdResponse.status()).toBe(201)
  const third=await thirdResponse.json() as {id:string;name:string}
  async function flow(name:string,port:string,schedule:string){
    const result=await page.request.post(api+'/flows',{
      data:{source_id:source.id,target_id:target.id,name,protocol:'HTTPS',port,schedule,
        security:'TLS',data_description:'QA data for '+name,verification:'verified'}
    })
    expect(result.status()).toBe(201)
    return await result.json()
  }
  const selected=await flow('Payroll','443','daily')
  const sibling=await flow('Work schedule','8443','hourly')
  const layoutUrl=api+'/board/layout/'+systemId
  const manual={source_handle:'out-bottom-2',target_handle:'in-top-2'}
  const layout=await page.request.put(layoutUrl,{data:{
    positions:{[source.id]:{x:60,y:60},[target.id]:{x:440,y:60},[third.id]:{x:440,y:310}},
    flow_anchors:{[selected.id]:manual,[sibling.id]:manual},
  }})
  expect(layout.ok(),await layout.text()).toBe(true)
  const readPair=async()=>{
    const response=await page.request.get(api+'/flows')
    expect(response.ok()).toBe(true)
    const rows=await response.json() as Array<{id:string}>
    return [rows.find(row=>row.id===selected.id),rows.find(row=>row.id===sibling.id)]
  }
  const openEditor=async()=>{
    await openWorkspace(page,'Компоненты')
    await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
    await page.getByRole('button',{name:'Редактировать схему'}).click()
    const chooser=page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'})
    if(await chooser.isVisible())await chooser.selectOption(systemId)
    return page.getByRole('region',{name:'Редактор архитектурной схемы'})
  }
  await page.goto('/')
  const editor=await openEditor()
  await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
  await editor.getByRole('button',{name:'Выбрать поток 2 потока',exact:true}).click()
  const selection=editor.getByRole('region',{name:'Потоки выбранной стрелки'})
  await expect(editor.getByRole('heading',{name:'Выбор потока',exact:true})).toBeVisible()
  await expect(editor.getByLabel('Откуда',{exact:true})).toHaveCount(0)
  await expect(selection.getByRole('button')).toHaveCount(2)
  await selection.getByRole('button',{name:/^Payroll/}).click()
  await expect(editor.getByRole('heading',{name:'Выбранный поток',exact:true})).toBeVisible()
  const form=editor.getByRole('form',{name:'Редактирование существующего потока'})
  await expect(form.getByRole('textbox',{name:'Название потока'})).toHaveValue('Payroll')
  await expect(form.getByRole('textbox',{name:'Протокол'})).toHaveValue('HTTPS')

  const reconnect=form.getByRole('group',{name:'Переподключить выбранный поток'})
  await expect(form.locator('button[type=submit]')).toHaveCount(1)
  const receiver=reconnect.getByRole('combobox',{name:'Получатель выбранного потока',exact:true})
  await expect(receiver).toHaveValue(target.id)
  await receiver.selectOption(source.id)
  await form.getByLabel('Порт',{exact:true}).fill('7443')
  await form.getByRole('button',{name:'Добавить изменение в черновик',exact:true}).click()
  await expect(form.getByRole('alert')).toHaveText('Выберите разные компоненты отправителя и получателя.')
  await expect(editor.getByRole('button',{name:'Черновик: 0 изменений'})).toBeDisabled()
  await receiver.selectOption(third.id)
  await form.getByRole('button',{name:'Добавить изменение в черновик',exact:true}).click()
  await expect(editor.locator('.react-flow__edge')).toHaveCount(2)
  expect(await readPair()).toEqual([selected,sibling])

  const reason='QA-WORK: reconnect only '+selected.id
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await dock.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill(reason)
  await dock.getByRole('button',{name:'Проверить изменения (1)'}).click()
  const review=editor.getByRole('dialog',{name:'Подтверждение изменений архитектуры'})
  await expect(review).toContainText('Изменение потока: Payroll')
  await expect(review).toContainText('Было: '+source.name+' → '+target.name)
  await expect(review).toContainText('Станет: '+source.name+' → '+third.name)
  await expect(review).toContainText('Порт: 443 → 7443')
  await expect(review).not.toContainText('Изменение потока: Work schedule')
  await review.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  await expect(review).toHaveCount(0)

  await page.reload()
  const reopened=await openEditor()
  await expect(reopened.locator('.react-flow__edge')).toHaveCount(2)
  const label=(name:string)=>reopened.getByRole('button',{name:'Выбрать поток '+name,exact:true})
  const selector=reopened.getByRole('combobox',{name:'Выбрать поток на схеме',exact:true})
  const savedReceiver=reopened.getByRole('combobox',{name:'Получатель выбранного потока',exact:true})
  await label('Payroll').click()
  await expect(selector).toHaveValue(selected.id)
  await expect(savedReceiver).toHaveValue(third.id)
  await label('Work schedule').click()
  await expect(selector).toHaveValue(sibling.id)
  await expect(savedReceiver).toHaveValue(target.id)
  expect(await readPair()).toEqual([{...selected,target_id:third.id,port:'7443'},sibling])
  const anchors=(await (await page.request.get(layoutUrl)).json()).flow_anchors
  expect(anchors[sibling.id]).toEqual(manual)
  expect(anchors[selected.id]).toMatchObject({source_handle:expect.stringMatching(/^out-/),target_handle:expect.stringMatching(/^in-/)})
  expect(anchors[selected.id]).not.toEqual(manual)
  const response=await page.request.get(api+'/board/audit?system_id='+systemId)
  expect(response.ok()).toBe(true)
  const entries=(await response.json() as Array<{reason:string;changes:object[]}>).filter(row=>row.reason===reason)
  expect(entries).toHaveLength(1)
  expect(entries[0].changes).toHaveLength(1)
  expect(entries[0].changes[0]).toMatchObject({
    action:'update_flow',id:selected.id,
    before:{source_id:source.id,target_id:target.id,port:'443'},after:{source_id:source.id,target_id:third.id,port:'7443'},
  })
})


test('unsaved architecture draft stays a compact overlay without shrinking the canvas',async({page})=>{
 const system=await seedSystem(page)
 await page.goto('/')
 await openWorkspace(page,'Компоненты')
 await page.getByRole('group',{name:'Представление компонентов'})
  .getByRole('button',{name:'Схема',exact:true}).click()
 await page.getByRole('button',{name:'Редактировать схему'}).click()
 const chooser=page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'})
 if(await chooser.isVisible())await chooser.selectOption(system)
 const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
 const canvas=editor.locator('.boardCanvas')
 const initial=await canvas.boundingBox()
 expect(initial).not.toBeNull()
 await editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  .getByRole('button',{name:'+ ВМ'}).click()
 await editor.getByPlaceholder('Новая ВМ').fill('QA draft VM')
 await editor.getByRole('button',{name:'Разместить на схеме'}).click()
 const banner=editor.locator('.boardPendingBanner')
 await expect(banner).toBeVisible()
 await expect(banner).toContainText('Не сохранено: 1 ВМ')
 await expect(banner).toHaveCSS('position','absolute')
 const overlay=await banner.boundingBox()
 const after=await canvas.boundingBox()
 expect(overlay&&after).toBeTruthy()
 expect(overlay!.height).toBeLessThan(140)
 expect(Math.abs(after!.height-initial!.height)).toBeLessThan(5)
 expect(after!.height).toBeGreaterThan(430)
})

test('Fit View returns all saved network frames into view even without VMs',async({page})=>{
 const api='http://127.0.0.1:8001/api'
 const system=await page.request.post(api+'/objects',{data:{name:'QA-WORK frames '+Date.now(),kind:'system'}})
 expect(system.status()).toBe(201)
 const systemId=(await system.json()).id as string
 const createNetwork=async(kind:'vrf'|'vlan')=>{
  const r=await page.request.post(api+'/networks',{data:{name:'QA-WORK fit '+kind+' '+Date.now(),kind}})
  expect(r.status()).toBe(201)
  return 'network:'+(await r.json()).id
 }
 const vrf=await createNetwork('vrf'),vlan=await createNetwork('vlan')
 const layout=await page.request.put(api+'/board/layout/'+systemId,{data:{positions:{
  [vrf]:{x:90,y:110,width:1050,height:680},
  [vlan]:{x:400,y:210,width:600,height:470,parent_id:vrf}
 }}})
 expect(layout.ok()).toBeTruthy()
 await page.setViewportSize({width:1440,height:900})
 await page.goto('/')
 await openWorkspace(page,'Компоненты')
 await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
 await page.getByRole('button',{name:'Редактировать схему'}).click()
 await page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'}).selectOption(systemId)
 const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
 await expect(editor).toHaveAttribute('aria-busy','false')
 const framesFit=async(view:Locator)=>{
  return view.evaluate((pane,ids)=>{
   const bounds=pane.getBoundingClientRect()
   return ids.every(id=>{
    const frame=[...pane.querySelectorAll<HTMLElement>('.react-flow__node')].find(n=>n.dataset.id===id)
    const r=frame?.getBoundingClientRect()
    return !!r&&r.width>0&&r.height>0&&r.left>=bounds.left&&r.top>=bounds.top
     &&r.right<=bounds.right&&r.bottom<=bounds.bottom
   })
  },[vrf,vlan])
 }
 const pane=editor.locator('.react-flow')
 await expect.poll(()=>framesFit(pane)).toBe(true)
 const fit=editor.getByRole('button',{name:'Показать всё'})
 await expect(fit).toBeEnabled()
 const zoom=pane.locator('.react-flow__controls-zoomin')
 for(let i=0;i<4;i++)await zoom.click()
 await expect.poll(()=>framesFit(pane)).toBe(false)
 await fit.click()
 await expect.poll(()=>framesFit(pane)).toBe(true)
 await page.getByRole('button',{name:'Завершить редактирование'}).click()
 const viewer=page.locator('.miniArchitecture[data-active-graph="infrastructure"] .react-flow')
 for(const width of [1440,768,390,360]){
  await page.setViewportSize({width,height:900})
  await expect.poll(()=>framesFit(viewer),{message:"Network frames fit the viewer at "+width+"px"}).toBe(true)
 }
})

for(const width of [1440,768,390,360])test('component overview and editor keep the same card geometry at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:900})
  const linked=width!==1440
  const systemId=await seedSystem(page)
  // No saved positions or network membership. Force several automatic rows.
  const ids:string[]=[]
  for(let index=0;index<6;index++){
    const component=await page.request.post('http://127.0.0.1:8001/api/infra',{data:{
      system_id:systemId,kind:'vm',name:index===5?'QA-WORK-Длинное название компонента для проверки переноса и назначения':'QA-WORK-Layout row '+index,
      description:index===5?'Длинное назначение компонента. '.repeat(10):''
    }})
    expect(component.status()).toBe(201)
    ids.push((await component.json()).id)
  }
  if(linked){
    const flow=await page.request.post('http://127.0.0.1:8001/api/flows',{data:{
      source_id:ids[0],target_id:ids[1],name:'QA-WORK-Layout flow'
    }})
    expect(flow.status()).toBe(201)
  }
  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(systemId)

  const geometry=async(container:Locator)=>{
    const nodes=container.locator('.react-flow__node')
    await expect(nodes).toHaveCount(8)
    return nodes.evaluateAll(cards=>Object.fromEntries(cards.map(card=>{
      const element=card as HTMLElement
      const matrix=new DOMMatrix(element.style.transform)
      return [element.dataset.id,[matrix.e,matrix.f,element.offsetWidth,element.offsetHeight]]
    })))
  }
  const viewer=page.locator('.miniArchitecture[data-active-graph="infrastructure"]')
  const preview=await geometry(viewer)
  expect(new Set(Object.values(preview).map(point=>point[1])).size).toBeGreaterThan(1)
  if(width===1440){
    const passport=viewer.getByRole('button',{name:'Открыть паспорт компонента: QA-WORK-Layout row 0'})
    await passport.press('Enter')
    const panel=page.getByRole('dialog',{name:'Карточка компонента QA-WORK-Layout row 0'})
    await expect(panel).toBeVisible()
    await panel.getByRole('button',{name:'Закрыть карточку компонента'}).click()
    expect(await geometry(viewer)).toEqual(preview)
  }
  await page.getByRole('button',{name:'Редактировать схему'}).click()
  const editor=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(editor).toHaveAttribute('aria-busy','false')
  expect(await geometry(editor)).toEqual(preview)
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  expect(await geometry(viewer)).toEqual(preview)
  await page.reload()
  expect(await geometry(viewer)).toEqual(preview)
})

for(const mode of ['name filter','neighboring systems'])test('diagram keeps local component coordinates with '+mode,async({page})=>{
  const system=await seedSystem(page)
  const api='http://127.0.0.1:8001/api'
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json()).id as string
  }
  // IDs, not labels or screen-pixel locations, define the canvas positions.
  for(let index=0;index<6;index++)
    await create('/infra',{system_id:system,kind:index===5?'database':'vm',name:'QA-WORK-Visible '+index})
  const rows=(await (await page.request.get(api+'/infra')).json()) as Array<{id:string;system_id:string;name:string}>
  const locals=rows.filter(row=>row.system_id===system).sort((a,b)=>a.id.localeCompare(b.id))
  const neighborSystem=await create('/objects',{kind:'system',name:'QA-WORK-Adjacent '+Date.now()})
  const external=await create('/infra',{system_id:neighborSystem,kind:'vm',name:'QA-WORK-Adjacent component'})
  await create('/flows',{source_id:locals[0].id,target_id:external,name:'QA-WORK-Adjacent flow'})
  if(mode==='neighboring systems'){
    const layout=await page.request.put(api+'/board/layout/'+system,{data:{positions:{[locals[0].id]:{x:1500,y:210}}}})
    expect(layout.ok(),await layout.text()).toBe(true)
  }
  if(mode==='neighboring systems')await page.addInitScript(()=>{
    const native=window.ResizeObserver
    const pending:Array<()=>void>=[]
    let paused=false
    Object.defineProperty(window,'__pauseNodeResize',{value:()=>{paused=true}})
    Object.defineProperty(window,'__resumeNodeResize',{value:()=>{paused=false;pending.splice(0).forEach(run=>run())}})
    window.ResizeObserver=class extends native{
      constructor(callback:ResizeObserverCallback){
        super((entries,observer)=>{
          const nodes=entries.filter(entry=>entry.target.matches('.miniArchitecture .react-flow__node'))
          const other=entries.filter(entry=>!nodes.includes(entry))
          if(other.length)callback(other,observer)
          if(nodes.length){
            if(paused)pending.push(()=>callback(nodes.filter(entry=>entry.target.isConnected),observer))
            else callback(nodes,observer)
          }
        })
      }
    }
  })
  await page.goto('/components?system='+system)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  const viewer=page.locator('.miniArchitecture[data-active-graph="infrastructure"]')
  const node=(id:string)=>viewer.locator('.react-flow__node[data-id="'+id+'"]')
  const point=(id:string)=>node(id).evaluate(element=>{
    const matrix=new DOMMatrix((element as HTMLElement).style.transform)
    return [matrix.e,matrix.f]
  })
  await expect(viewer.locator('.react-flow__node')).toHaveCount(8)
  if(mode==='neighboring systems')await expect.poll(()=>point(locals[0].id)).toEqual([1500,210])
  const originals=await Promise.all(locals.map(row=>point(row.id)))
  if(mode==='name filter'){
    const matched=locals.at(-1)!
    const search=page.getByRole('textbox',{name:'Фильтр по названию'})
    await search.fill(matched.name)
    await expect(viewer.locator('.react-flow__node')).toHaveCount(1)
    expect(await point(matched.id)).toEqual(originals.at(-1))
    await search.clear()
    await expect(viewer.locator('.react-flow__node')).toHaveCount(8)
    const database=locals.find(row=>row.name==='QA-WORK-Visible 5')!
    const kind=page.getByRole('combobox',{name:'Фильтр типа объекта'})
    await kind.selectOption('database')
    await expect(viewer.locator('.react-flow__node')).toHaveCount(1)
    expect(await point(database.id)).toEqual(originals[locals.indexOf(database)])
    await kind.selectOption('all')
    await expect(viewer.locator('.react-flow__node')).toHaveCount(8)
    expect(await Promise.all(locals.map(row=>point(row.id)))).toEqual(originals)
    return
  }
  const adjacent=page.getByRole('checkbox',{name:'Смежные ИС'})
  await adjacent.check()
  await expect(node(external)).toBeVisible()
  const edge=viewer.locator('.react-flow__edge')
  await expect(edge).toHaveCount(1)
  const edgeId=await edge.getAttribute('data-id')
  expect(edgeId).toContain(locals[0].id)
  expect(edgeId).toContain(external)
  expect(await Promise.all(locals.map(row=>point(row.id)))).toEqual(originals)
  expect((await point(external))[0]).toBeGreaterThan(Math.max(...originals.map(([x])=>x))+245)
  // Opening unrelated controls triggers parent renders, not new node geometry.
  const views=page.getByRole('button',{name:'Сохранённые виды',exact:false})
  // Existing measured nodes should retain their edge even when a fresh
  // ResizeObserver delivery is delayed. This does not fake any geometry.
  await page.evaluate(()=>(window as unknown as {__pauseNodeResize:()=>void}).__pauseNodeResize())
  for(let n=0;n<3;n++){
    await views.click()
    await expect(edge).toHaveCount(1)
    await expect(edge).toHaveAttribute('data-id',edgeId!)
    await expect(edge.locator('path.react-flow__edge-path')).toHaveAttribute('d',/^M.+/)
    expect(await Promise.all(locals.map(row=>point(row.id)))).toEqual(originals)
    await views.click()
    await expect(edge).toHaveCount(1)
  }
  await page.evaluate(()=>(window as unknown as {__resumeNodeResize:()=>void}).__resumeNodeResize())
  await adjacent.uncheck()
  await expect(edge).toHaveCount(0)
  await expect(node(external)).toHaveCount(0)
  expect(await Promise.all(locals.map(row=>point(row.id)))).toEqual(originals)
})
