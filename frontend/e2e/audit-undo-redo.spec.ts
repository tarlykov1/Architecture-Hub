import {test,expect,type Page} from '@playwright/test'

test.describe.configure({retries:0})

test.beforeEach(async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
})

const api='http://127.0.0.1:8001'
async function setup(page:Page){
  const suffix=String(Date.now())+'-'+String(Math.floor(Math.random()*1000))
  const created=await page.request.post(api+'/api/objects',{data:{kind:'system',name:'QA-WORK-UNDO-'+suffix}})
  expect(created.status(),await created.text()).toBe(201)
  const system=(await created.json()).id as string
  const components:string[]=[]
  for(const name of ['QA-WORK-Undo-Source-'+suffix,'QA-WORK-Undo-Target-'+suffix]){
    const response=await page.request.post(api+'/api/infra',{data:{system_id:system,kind:'vm',name}})
    expect(response.status(),await response.text()).toBe(201)
    components.push((await response.json()).id as string)
  }
  await page.goto('/components?system='+system)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(board).toHaveAttribute('aria-busy','false')
  const tools=board.getByRole('toolbar',{name:'Инструменты архитектуры'})
  return {system,suffix,components,board,tools}
}

test('AH-QA-19: create VM, undo/redo twice and keep technical registry unchanged',async({page})=>{
  const {board,tools,suffix}=await setup(page)
  const name='QA-WORK-Undo-New-'+suffix
  const undo=tools.getByRole('button',{name:'Отменить действие'})
  const redo=tools.getByRole('button',{name:'Повторить действие'})
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()
  await tools.getByRole('button',{name:'+ ВМ'}).click()
  await board.getByPlaceholder('Новая ВМ').fill(name)
  await board.getByRole('button',{name:'Разместить на схеме'}).click()
  const newVM=board.locator('.react-flow__node-boardComponent').filter({hasText:name})
  await expect(newVM).toBeVisible()
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(newVM).toHaveCount(0)
  await expect(redo).toBeEnabled()
  await redo.click()
  await expect(newVM).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(newVM).toHaveCount(0)
  await page.keyboard.press('Control+Shift+z')
  await expect(newVM).toBeVisible()
  const rows=(await (await page.request.get(api+'/api/infra')).json()) as Array<{name:string}>
  expect(rows.some(row=>row.name===name)).toBe(false)
})

test('AH-QA-19: moving an existing VM restores coordinates and clears history after save',async({page})=>{
  const {board,tools,components,system}=await setup(page)
  const node=board.locator('.react-flow__node[data-id="'+components[0]+'"]')
  await expect(node).toBeVisible()
  const position=()=>node.evaluate(el=>{
    const transform=new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return {x:transform.m41,y:transform.m42}
  })
  const initial=await position()
  const box=await node.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2)
  await page.mouse.down()
  await page.mouse.move(box!.x+box!.width/2+88,box!.y+box!.height/2+45,{steps:10})
  await page.mouse.up()
  await expect.poll(async()=> (await position()).x).toBeGreaterThan(initial.x+25)
  const moved=await position()
  await tools.getByRole('button',{name:'Отменить действие'}).click()
  await expect.poll(async()=> (await position()).x).toBeCloseTo(initial.x,0)
  await tools.getByRole('button',{name:'Повторить действие'}).click()
  await expect.poll(async()=> (await position()).x).toBeCloseTo(moved.x,0)
  await tools.getByRole('button',{name:'Сохранить расположение'}).click()
  await expect(board.getByRole('status')).toContainText('Расположение схемы сохранено.')
  await expect(tools.getByRole('button',{name:'Отменить действие'})).toBeDisabled()
  await expect(tools.getByRole('button',{name:'Повторить действие'})).toBeDisabled()
  const layout=await page.request.get(api+'/api/board/layout/'+system)
  expect(layout.status()).toBe(200)
  const saved=(await layout.json()).positions as Record<string,{x:number;y:number}>
  expect(saved[components[0]].x).toBeCloseTo(moved.x,0)
})

test('AH-QA-19: drawing a new flow is reversible without committing an API record',async({page})=>{
  const {board,tools,components}=await setup(page)
  await tools.getByRole('button',{name:'→ Поток'}).click()
  await board.locator('.react-flow__node[data-id="'+components[0]+'"] .boardComponentClickArea').click()
  await board.locator('.react-flow__node[data-id="'+components[1]+'"] .boardComponentClickArea').click()
  await expect(board.locator('.react-flow__edge')).toHaveCount(1)
  await expect(board.getByRole('button',{name:'Проверить изменения (1)'})).toBeVisible()
  await tools.getByRole('button',{name:'Отменить действие'}).click()
  await expect(board.locator('.react-flow__edge')).toHaveCount(0)
  await tools.getByRole('button',{name:'Повторить действие'}).click()
  await expect(board.locator('.react-flow__edge')).toHaveCount(1)
  const rows=(await (await page.request.get(api+'/api/flows')).json()) as Array<{source_id:string;target_id:string}>
  expect(rows.some(row=>row.source_id===components[0]&&row.target_id===components[1])).toBe(false)
})

for(const kind of ['vrf','vlan'] as const)test('AH-QA-19: resize and move '+kind.toUpperCase()+' with ordered undo/redo',async({page})=>{
  const unique='QA-WORK-RESIZE-'+Date.now()
  const systemRes=await page.request.post(api+'/api/objects',{data:{kind:'system',name:unique}})
  expect(systemRes.status(),await systemRes.text()).toBe(201)
  const system=(await systemRes.json()).id as string
  const vmRes=await page.request.post(api+'/api/infra',{data:{system_id:system,kind:'vm',name:unique+'-VM'}})
  expect(vmRes.status(),await vmRes.text()).toBe(201)
  const vm=(await vmRes.json()).id as string
  const networkRes=await page.request.post(api+'/api/networks',{data:{kind,name:unique+'-'+kind.toUpperCase()}})
  expect(networkRes.status(),await networkRes.text()).toBe(201)
  const network=(await networkRes.json()).id as string
  const nicRes=await page.request.post(api+'/api/network-interfaces',{data:{item_id:vm,name:'eth0',[kind+'_id']:network}})
  expect(nicRes.status(),await nicRes.text()).toBe(201)
  const seed=await page.request.put(api+'/api/board/layout/'+system,{data:{positions:{
    ['network:'+network]:{x:30,y:30,width:600,height:420},
    [vm]:{x:80,y:95},
  }}})
  expect(seed.status(),await seed.text()).toBe(200)
  await page.goto('/components?system='+system)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await expect(board).toHaveAttribute('aria-busy','false')
  const tools=board.getByRole('toolbar',{name:'Инструменты архитектуры'})
  const node=board.locator('.react-flow__node[data-id="network:'+network+'"]')
  await expect(node).toBeVisible()
  // Model width and viewport zoom are separate. Main CI reported screen
  // width 600px → 540px; the screen width alone cannot prove a model resize.
  const modelWidth=()=>node.evaluate(el=>parseFloat((el as HTMLElement).style.width))
  const width=()=>node.evaluate(el=>(el as HTMLElement).getBoundingClientRect().width)
  await expect.poll(modelWidth).toBe(600)
  const initial=await width()
  const gripLocator=node.locator('.react-flow__resize-control.handle').last()
  await expect(gripLocator).toBeVisible()
  const grip=await gripLocator.boundingBox()
  expect(grip).not.toBeNull()
  // Readiness must mean the camera has settled, not just the layout GET.
  // Let any queued frames execute before touching the resize affordance.
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const settledGrip=await gripLocator.boundingBox()
  expect(settledGrip).not.toBeNull()
  expect(settledGrip!.x).toBeCloseTo(grip!.x,0)
  expect(settledGrip!.y).toBeCloseTo(grip!.y,0)
  expect(await width()).toBeCloseTo(initial,0)
  await page.mouse.move(grip!.x+grip!.width/2,grip!.y+grip!.height/2)
  expect(await gripLocator.evaluate(el=>{
    const r=el.getBoundingClientRect()
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el
  })).toBe(true)
  await page.mouse.down()
  await page.mouse.move(grip!.x+grip!.width/2+90,grip!.y+grip!.height/2+35,{steps:12})
  await page.mouse.up()
  await expect.poll(modelWidth).toBeGreaterThan(620)
  await expect.poll(width).toBeGreaterThan(initial+20)
  const expandedModel=await modelWidth()
  const expanded=await width()
  const x=()=>node.evaluate(el=>new DOMMatrix((el as HTMLElement).style.transform).e)
  const originalX=await x()
  const header=await node.locator('.boardNetworkDragArea').boundingBox()
  expect(header).not.toBeNull()
  await page.mouse.move(header!.x+header!.width/2,header!.y+header!.height/2)
  await page.mouse.down()
  await page.mouse.move(header!.x+header!.width/2+70,header!.y+header!.height/2+35,{steps:12})
  await page.mouse.up()
  await expect.poll(x).toBeGreaterThan(originalX+20)
  const movedX=await x()

  const undo=tools.getByRole('button',{name:'Отменить действие'})
  const redo=tools.getByRole('button',{name:'Повторить действие'})
  await undo.click()
  await expect.poll(x).toBeCloseTo(originalX,2)
  await expect.poll(width).toBeCloseTo(expanded,0)
  await expect.poll(modelWidth).toBeCloseTo(expandedModel,2)
  await undo.click()
  await expect.poll(modelWidth).toBe(600)
  await expect.poll(width).toBeCloseTo(initial,0)
  await expect(undo).toBeDisabled()
  await redo.click()
  await expect.poll(modelWidth).toBeCloseTo(expandedModel,2)
  await expect.poll(width).toBeCloseTo(expanded,0)
  await expect.poll(x).toBeCloseTo(originalX,2)
  await redo.click()
  await expect.poll(x).toBeCloseTo(movedX,2)
  await expect(redo).toBeDisabled()
  const readLayout=async()=>(await (await page.request.get(api+'/api/board/layout/'+system)).json()).positions as Record<string,{x:number;width:number}>
  expect((await readLayout())['network:'+network]).toMatchObject({x:30,width:600})
  // The disabled Undo button is also rendered while a PUT is pending;
  // it is not evidence that the server has committed the new geometry.
  // Hold the real request and prove the old layout remains until it finishes.
  const finalWidth=await node.evaluate(el=>parseFloat((el as HTMLElement).style.width))
  expect(finalWidth).toBeGreaterThan(600)
  const saveButton=tools.getByRole('button',{name:'Сохранить расположение'})
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/board/layout/'+system,async route=>{
    if(route.request().method()==='PUT')await gate
    await route.continue()
  })
  const isSave=(request:import('@playwright/test').Request)=>request.method()==='PUT'&&request.url().endsWith('/api/board/layout/'+system)
  const pendingRequest=page.waitForRequest(isSave)
  const savedResponse=page.waitForResponse(response=>isSave(response.request()))
  try{
    await saveButton.click()
    await pendingRequest
    await expect(saveButton).toBeDisabled()
    await expect(undo).toBeDisabled()
    expect((await readLayout())['network:'+network]).toMatchObject({x:30,width:600})
  }finally{release()}
  const response=await savedResponse
  expect(response.status(),await response.text()).toBe(200)
  await expect(board.getByRole('status')).toContainText('Расположение схемы сохранено.')
  await expect(undo).toBeDisabled()
  await expect(saveButton).toBeDisabled()
  const saved=await readLayout()
  expect(saved['network:'+network].width).toBeGreaterThan(600)
  expect(saved['network:'+network].width).toBeCloseTo(finalWidth,2)
  expect(saved['network:'+network].x).toBeCloseTo(movedX,2)
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  await page.reload()
  const reopened=page.locator('.miniArchitecture .react-flow__node[data-id="network:'+network+'"]')
  await expect(reopened).toBeVisible()
  await expect.poll(()=>reopened.evaluate(element=>parseFloat((element as HTMLElement).style.width))).toBeCloseTo(saved['network:'+network].width,2)
  await expect.poll(()=>reopened.evaluate(element=>new DOMMatrix((element as HTMLElement).style.transform).e)).toBeCloseTo(movedX,2)
})

test('AH-QA-19: creating VRF and VLAN is reversible before review',async({page})=>{
  const {board,tools,suffix,system}=await setup(page)
  const kinds=['vrf','vlan'] as const
  const names=kinds.map(kind=>'QA-WORK-Create-'+kind+'-'+suffix)
  const read=async(path:string)=>{
    const response=await page.request.get(api+'/api/'+path)
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const before=await read('board/layout/'+system)
  const auditBefore=await read('board/audit?system_id='+system)
  const area=board.getByRole('region',{name:'Поле рисования контейнера'})
  const frame=(name:string)=>board.locator('.react-flow__node-boardNetwork').filter({hasText:name})
  for(const [index,kind] of kinds.entries()){
    await tools.getByRole('button',{name:'▭ Сеть / контейнер'}).click()
    await board.getByRole('textbox',{name:/Название сети/}).fill(names[index])
    await board.getByRole('combobox',{name:'Тип',exact:true}).selectOption(kind)
    const bounds=await area.boundingBox()
    expect(bounds).not.toBeNull()
    const x=bounds!.x+50+index*225,y=bounds!.y+130
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+155,y+105,{steps:8})
    await page.mouse.up()
    await expect(frame(names[index])).toHaveCount(1)
  }

  const undo=tools.getByRole('button',{name:'Отменить действие'})
  const redo=tools.getByRole('button',{name:'Повторить действие'})
  await undo.click()
  await expect(frame(names[0])).toBeVisible()
  await expect(frame(names[1])).toHaveCount(0)
  await undo.click()
  await expect(frame(names[0])).toHaveCount(0)
  await expect(undo).toBeDisabled()
  await redo.click()
  await expect(frame(names[0])).toBeVisible()
  await expect(frame(names[1])).toHaveCount(0)
  await redo.click()
  await expect(frame(names[1])).toBeVisible()
  await expect(redo).toBeDisabled()
  await expect(board.getByRole('button',{name:'Проверить изменения (2)'})).toBeVisible()
  expect(await read('board/layout/'+system)).toEqual(before)
  const networks=(await read('networks')) as Array<{name:string}>
  expect(networks.filter(row=>names.includes(row.name))).toEqual([])
  expect(await read('board/audit?system_id='+system)).toEqual(auditBefore)
})
