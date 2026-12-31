import {openWorkspace} from './workspaceNavigation'
import {test,expect,type Page} from '@playwright/test'

test.beforeEach(async({page})=>{
 await page.addInitScript(()=>{
  sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token')
 })
})

async function seed(page:Page){
 const unique=Date.now()+''+Math.floor(Math.random()*1000)
 const response=await page.request.post('http://127.0.0.1:8001/api/objects',
  {data:{name:'Eight port test '+unique,kind:'system'}})
 expect(response.status()).toBe(201)
 const system=(await response.json()).id as string
 const items=[]
 for(const name of ['Anchor source '+unique,'Anchor target '+unique]){
  const r=await page.request.post('http://127.0.0.1:8001/api/infra',
   {data:{system_id:system,name,kind:'vm',description:'Eight port scenario'}})
  expect(r.status()).toBe(201)
  items.push(await r.json())
 }
 return {system,source:items[0] as {id:string;name:string},target:items[1] as {id:string;name:string}}
}

async function openBoard(page:Page,system:string){
 await page.goto('/')
 await openWorkspace(page,'Компоненты')
 await page.getByRole('group',{name:'Представление компонентов'})
  .getByRole('button',{name:'Схема',exact:true}).click()
 await page.getByRole('button',{name:'Редактировать схему'}).click()
 const choose=page.getByRole('combobox',{name:'Выбрать ИС для редактора компонентов'})
 if(await choose.isVisible())await choose.selectOption(system)
 return page.getByRole('region',{name:'Редактор архитектурной схемы'})
}

async function drag(page:Page,start:import('@playwright/test').Locator,end:import('@playwright/test').Locator){
 await expect(start).toBeVisible()
 await expect(end).toBeAttached()
 // React Flow may still be fitting the viewport after a staged edit.
 // Use the handle coordinates only after the canvas has settled.
 let previous: string|undefined
 await expect.poll(async()=>{
  const geometry=JSON.stringify(await Promise.all([start.boundingBox(),end.boundingBox()]))
  const stable=geometry===previous&&!geometry.includes('null')
  previous=geometry
  return stable
 }).toBe(true)
 const a=await start.boundingBox(),b=await end.boundingBox()
 expect(a).not.toBeNull();expect(b).not.toBeNull()
 await page.mouse.move(a!.x+a!.width/2,a!.y+a!.height/2)
 await page.mouse.down()
 try {
  await page.mouse.move(b!.x+b!.width/2,b!.y+b!.height/2,{steps:16})
  const target=await end.boundingBox()
  expect(target).not.toBeNull()
  await page.mouse.move(target!.x+target!.width/2,target!.y+target!.height/2)
 } finally {
  await page.mouse.up()
 }
}

const anchorPairs=[
 ['out-top-1','in-bottom-1'],
 ['out-top-2','in-bottom-2'],
 ['out-right-1','in-left-1'],
 ['out-right-2','in-left-2'],
 ['out-bottom-1','in-top-2'],
 ['out-bottom-2','in-top-1'],
 ['out-left-1','in-right-1'],
 ['out-left-2','in-right-2'],
] as const

function flowEdgeId(sourceId:string,targetId:string,sourceHandle:string,targetHandle:string){
 return 'flow-pair:'+ [sourceId,targetId,sourceHandle,targetHandle].join('|')
}

const anchorScenarios=[
 ...anchorPairs.map(([sourceHandle,targetHandle],index)=>({sourceHandle,targetHandle,index,rapidClick:false})),
 {sourceHandle:anchorPairs[6][0],targetHandle:anchorPairs[6][1],index:6,rapidClick:true},
]
for(const {index,sourceHandle,targetHandle,rapidClick} of anchorScenarios){
 const [nextSource,nextTarget]=anchorPairs[(index+4)%anchorPairs.length]
 test('draw '+sourceHandle+' → '+targetHandle+' and move both ends to new anchors'+(rapidClick?' – genuine click inside drag suppression interval':''),async({page})=>{
  const {system,source,target}=await seed(page)
  const layout=await page.request.put('http://127.0.0.1:8001/api/board/layout/'+system,{
   data:{positions:{[source.id]:{x:70,y:80},[target.id]:{x:350,y:80}}}
  })
  expect(layout.ok()).toBeTruthy()
  const editor=await openBoard(page,system)
  await editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
   .getByRole('button',{name:'→ Поток'}).click()
  const origin=editor.locator('.react-flow__node[data-id="'+source.id+'"]')
  const recipient=editor.locator('.react-flow__node[data-id="'+target.id+'"]')
  await expect(origin.locator('.flowPortSource')).toHaveCount(8)
  await expect(origin.locator('.flowPortTarget')).toHaveCount(8)
  await expect(recipient.locator('.flowPortSource.boardConnectionHandleActive')).toHaveCount(8)
  const edge=editor.locator('.react-flow__edge')
  const expectAnchors=async(out:string,entry:string)=>{
   await expect(edge).toHaveAttribute('data-id',flowEdgeId(source.id,target.id,out,entry))
  }
  // Keep the genuine click within the previous drag's suppression window
  // regardless of machine speed. Timers, pointer events and backend remain real.
  if(rapidClick)await page.evaluate(()=>{const t=Date.now();Date.now=()=>t})
  await drag(page,origin.locator('[data-anchor="'+sourceHandle+'"]'),
   recipient.locator('[data-anchor="'+targetHandle+'"]'))
  await expectAnchors(sourceHandle,targetHandle)
  const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
  await dock.getByPlaceholder('Например: актуализация схемы ИС после изменения сети')
   .fill('Confirmed chosen anchors for integration')
  await dock.getByRole('button',{name:'Проверить изменения (1)'}).click()
  const review=editor.getByRole('dialog',{name:'Подтверждение изменений архитектуры'})
  await review.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
  await expect(review).toHaveCount(0)
  const readFlows=async()=>{
   const response=await page.request.get('http://127.0.0.1:8001/api/flows')
   expect(response.ok()).toBeTruthy()
   return (await response.json() as Array<{id:string;source_id:string;target_id:string}>)
    .filter(f=>f.source_id===source.id&&f.target_id===target.id)
  }
  const saved=await readFlows()
  expect(saved).toHaveLength(1)
  const readAnchors=async()=>{
   const response=await page.request.get('http://127.0.0.1:8001/api/board/layout/'+system)
   expect(response.ok()).toBeTruthy()
   return (await response.json()).flow_anchors[saved[0].id]
  }
  const initial={source_handle:sourceHandle,target_handle:targetHandle}
  await expect.poll(readAnchors).toEqual(initial)

  await editor.getByRole('button',{name:/Выбрать поток/}).click()
  await expect(editor.getByRole('combobox',{name:'Выбрать поток на схеме'})).toHaveValue(saved[0].id)
  await expectAnchors(sourceHandle,targetHandle)
  await expect(dock.getByRole('button',{name:/Проверить изменения/})).toHaveCount(0)
  await drag(page,editor.getByRole('button',{name:'Перенести начало стрелки'}),
   origin.locator('[data-anchor="'+nextSource+'"]'))
  await expectAnchors(nextSource,targetHandle)
  await drag(page,editor.getByRole('button',{name:'Перенести конец стрелки'}),
   recipient.locator('[data-anchor="'+nextTarget+'"]'))
  await expectAnchors(nextSource,nextTarget)
  expect(await readAnchors()).toEqual(initial)
  await editor.getByRole('button',{name:'Сохранить расположение'}).click()
  await expect.poll(readAnchors).toEqual({source_handle:nextSource,target_handle:nextTarget})
  expect(await readFlows()).toEqual(saved)
  const edgeId=flowEdgeId(source.id,target.id,nextSource,nextTarget)
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  const viewer=page.locator('.miniArchitecture[data-active-graph="infrastructure"]')
  await expect(viewer.locator('.react-flow__edge')).toHaveAttribute('data-id',edgeId)
  const reopened=await openBoard(page,system)
  await expect(reopened.locator('.react-flow__edge')).toHaveAttribute('data-id',edgeId)
 })
}

test('top to top and right to left drag each create exactly one flow',async({page})=>{
 const {system,source,target}=await seed(page)
 const editor=await openBoard(page,system)
 await editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
  .getByRole('button',{name:'→ Поток'}).click()
 const origin=editor.locator('.react-flow__node[data-id="'+source.id+'"]')
 const recipient=editor.locator('.react-flow__node[data-id="'+target.id+'"]')
 await expect(origin.locator('.flowPortSource.boardConnectionHandleActive')).toHaveCount(8)

 // Regression for the intermittently failing main CI scenario: the first
 // source/target handles are both above the cards and the pointer travels
 // horizontally across React Flow's pane.
 await drag(page,origin.locator('[data-anchor="out-top-1"]'),
  recipient.locator('[data-anchor="in-top-1"]'))
 await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
 await expect(editor.getByRole('button',{name:'Проверить изменения (1)'})).toBeVisible()

 // Starting a second flow must neither duplicate the first nor lose its
 // chosen port when the component data rerenders after staging.
 await drag(page,origin.locator('[data-anchor="out-right-2"]'),
  recipient.locator('[data-anchor="in-left-2"]'))
 // Two separate anchor pairs may be drawn on two lanes; a shared anchor
 // can also be grouped visually. In both cases two technical records must exist.
 await expect.poll(async()=>editor.locator('.react-flow__edge').count()).toBeGreaterThan(0)
 await expect(editor.getByRole('button',{name:'Проверить изменения (2)'})).toBeVisible()
 const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
 await dock.getByPlaceholder('Например: актуализация схемы ИС после изменения сети').fill('Two independent anchored flows')
 await dock.getByRole('button',{name:'Проверить изменения (2)'}).click()
 const review=editor.getByRole('dialog',{name:'Подтверждение изменений архитектуры'})
 await expect(review.locator('li')).toHaveCount(2)
 await expect(review).toContainText('Создание потока')
})

test('reconnect a saved flow to another VM and keep the chosen port after reopening',async({page})=>{
 const {system,source,target}=await seed(page)
 const replacement=await page.request.post('http://127.0.0.1:8001/api/infra',{
  data:{system_id:system,name:'Replacement receiver',kind:'vm'}
 })
 expect(replacement.status()).toBe(201)
 const replacementId=(await replacement.json()).id as string
 const created=await page.request.post('http://127.0.0.1:8001/api/flows',{
  data:{source_id:source.id,target_id:target.id,name:'Existing export',protocol:'HTTPS',port:'443'}
 })
 expect(created.status()).toBe(201)
 const flowId=(await created.json()).id as string
 const readFlows=async()=>(await (await page.request.get('http://127.0.0.1:8001/api/flows')).json()) as
  Array<{id:string;source_id:string;target_id:string;protocol:string;port:string}>
 const read=async(path:string)=>{
  const response=await page.request.get('http://127.0.0.1:8001/api/'+path)
  expect(response.ok()).toBe(true)
  return response.json()
 }
 const readLayout=()=>read('board/layout/'+system)
 const readAudit=async()=>await read('board/audit?system_id='+system) as Array<{reason:string;changes:Array<{action:string;id:string}>}>
 const originalRow=(await readFlows()).find(f=>f.id===flowId)
 const originalLayout=await readLayout()
 const originalAudit=await readAudit()
 expect(originalRow?.target_id).toBe(target.id)
 const editor=await openBoard(page,system)
 const edge=editor.locator('.react-flow__edge')
 await expect(edge).toHaveAttribute('data-id',new RegExp(target.id))
 const originalEdge=await edge.getAttribute('data-id')
 expect(originalEdge).not.toBeNull()
 await editor.getByRole('button',{name:/Выбрать поток/}).first().click()
 const replacementNode=editor.locator('.react-flow__node[data-id="'+replacementId+'"]')
 const grip=editor.getByRole('button',{name:'Перенести конец стрелки'})
 await expect(grip).toBeVisible()
 await drag(page,grip,replacementNode.locator('[data-anchor="in-top-2"]'))
 const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
 await expect(dock.getByRole('form',{name:'Редактирование существующего потока'}))
  .toContainText('Replacement receiver')
 await expect(edge).toHaveAttribute('data-id',new RegExp(replacementId+'.*in-top-2'))
 const undo=editor.getByRole('button',{name:'Отменить действие'})
 const redo=editor.getByRole('button',{name:'Повторить действие'})
 await undo.focus()
 await page.keyboard.press('Control+z')
 await expect(edge).toHaveAttribute('data-id',originalEdge!)
 await expect(undo).toBeDisabled()
 await expect(redo).toBeEnabled()
 await expect(dock.getByRole('button',{name:'Проверить изменения (1)'})).toHaveCount(0)
 expect((await readFlows()).find(f=>f.id===flowId)).toEqual(originalRow)
 expect(await readLayout()).toEqual(originalLayout)
 expect(await readAudit()).toEqual(originalAudit)
 await redo.focus()
 await page.keyboard.press('Control+Shift+z')
 await expect(edge).toHaveAttribute('data-id',new RegExp(replacementId+'.*in-top-2'))
 await expect(redo).toBeDisabled()
 expect((await readFlows()).find(f=>f.id===flowId)).toEqual(originalRow)
 expect(await readLayout()).toEqual(originalLayout)
 expect(await readAudit()).toEqual(originalAudit)

 const reason=dock.getByPlaceholder('Например: актуализация схемы ИС после изменения сети')
 await reason.fill('Transfer export to replacement receiver')
 await dock.getByRole('button',{name:'Проверить изменения (1)'}).click()
 const review=editor.getByRole('dialog',{name:'Подтверждение изменений архитектуры'})
 await expect(review.getByText('Было: '+source.name+' → '+target.name,{exact:true})).toBeVisible()
 await expect(review.getByText('Станет: '+source.name+' → Replacement receiver',{exact:true})).toBeVisible()
 await review.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
 await expect(review).toHaveCount(0)
 const saved=await readFlows()
 expect(saved.filter(f=>f.source_id===source.id)).toEqual([
  expect.objectContaining({id:flowId,target_id:replacementId,protocol:'HTTPS',port:'443'})
 ])
 const layout=await page.request.get('http://127.0.0.1:8001/api/board/layout/'+system)
 expect((await layout.json()).flow_anchors[flowId].target_handle).toBe('in-top-2')
 const reopened=await openBoard(page,system)
 const reopenedEdge=reopened.locator('.react-flow__edge')
 await expect(reopenedEdge).toHaveCount(1)
 await expect(reopenedEdge).toHaveAttribute('data-id',new RegExp(replacementId+'.*in-top-2'))
 const audit=await readAudit()
 const updates=audit.filter(entry=>entry.reason==='Transfer export to replacement receiver')
 expect(updates).toHaveLength(1)
 expect(updates[0].changes).toEqual([expect.objectContaining({action:'update_flow',id:flowId})])
})

test('reconnecting one flow on a shared arrow preserves the other flow',async({page})=>{
 const {system,source,target}=await seed(page)
 const replacementResponse=await page.request.post('http://127.0.0.1:8001/api/infra',{
  data:{system_id:system,name:'Replacement sender',kind:'vm'}
 })
 expect(replacementResponse.status()).toBe(201)
 const replacement=(await replacementResponse.json()) as {id:string;name:string}
 const savedFlows=[]
 for(const name of ['Transfer this flow','Keep this flow']){
  const response=await page.request.post('http://127.0.0.1:8001/api/flows',{
   data:{source_id:source.id,target_id:target.id,name,protocol:'HTTPS',port:'443'}
  })
  expect(response.status()).toBe(201)
  savedFlows.push(await response.json())
 }
 const [moved,retained]=savedFlows

 const editor=await openBoard(page,system)
 const edges=editor.locator('.react-flow__edge')
 const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
 const pickFlow=async()=>{
  await expect(edges).toHaveCount(1)
  await editor.getByRole('button',{name:/Выбрать поток/}).first().click()
  const choices=dock.getByRole('region',{name:'Потоки выбранной стрелки'})
  await expect(choices.getByRole('button')).toHaveCount(2)
  await choices.getByRole('button',{name:/Transfer this flow/}).click()
 }
 const reconnect=async()=>{
  const grip=editor.getByRole('button',{name:'Перенести начало стрелки'})
  await expect(grip).toBeVisible()
  const port=editor.locator('.react-flow__node[data-id="'+replacement.id+'"] [data-anchor="out-bottom-2"]')
  await drag(page,grip,port)
  await expect(edges).toHaveCount(2)
 }
 await pickFlow()
 await reconnect()
 await dock.getByRole('button',{name:'Отменить правку потока'}).click()
 await expect(dock.getByRole('button',{name:/Проверить изменения/})).toHaveCount(0)
 await expect(edges).toHaveCount(1)
 const restoredChoices=dock.getByRole('region',{name:'Потоки выбранной стрелки'})
 await expect(restoredChoices.getByRole('button')).toHaveCount(2)
 await expect(restoredChoices.getByRole('button',{name:/Keep this flow/})).toBeVisible()
 await reconnect()

 await dock.getByPlaceholder('Например: актуализация схемы ИС после изменения сети')
  .fill('Move only the selected flow')
 await dock.getByRole('button',{name:'Проверить изменения (1)'}).click()
 const review=editor.getByRole('dialog',{name:'Подтверждение изменений архитектуры'})
 await expect(review.getByText('Станет: '+replacement.name+' → '+target.name,{exact:true})).toBeVisible()
 await review.getByRole('button',{name:'Подтвердить и записать в журнал'}).click()
 await expect(review).toHaveCount(0)

 const response=await page.request.get('http://127.0.0.1:8001/api/flows')
 const flows=(await response.json()) as Array<{id:string}>
 expect(flows.find(flow=>flow.id===moved.id)).toEqual({...moved,source_id:replacement.id})
 expect(flows.find(flow=>flow.id===retained.id)).toEqual(retained)
 const layout=await page.request.get('http://127.0.0.1:8001/api/board/layout/'+system)
 expect((await layout.json()).flow_anchors[moved.id].source_handle).toBe('out-bottom-2')
})


test('newly created unsaved flow exposes movable endpoints immediately',async({page})=>{
 const {system,source,target}=await seed(page)
 const editor=await openBoard(page,system)
 const tools=editor.getByRole('toolbar',{name:'Инструменты архитектуры'})
 await tools.getByRole('button',{name:'→ Поток'}).click()
 const origin=editor.locator('.react-flow__node[data-id="'+source.id+'"]')
 const destination=editor.locator('.react-flow__node[data-id="'+target.id+'"]')
 await drag(page,origin.locator('[data-anchor="out-bottom-2"]'),
  destination.locator('[data-anchor="in-top-1"]'))
 const edges=editor.locator('.react-flow__edge')
 await expect(edges).toHaveCount(1)
 // Before the fix, this freshly staged edge was missing from
 // selectedEdgeFlowIds and therefore had no orange draggable grips.
 await expect(editor.getByRole('button',{name:'Перенести начало стрелки'})).toBeVisible()
 const end=editor.getByRole('button',{name:'Перенести конец стрелки'})
 await expect(end).toBeVisible()
 await drag(page,end,destination.locator('[data-anchor="in-bottom-2"]'))
 await expect(edges).toHaveCount(1)
 await expect(edges.first()).toHaveAttribute('data-id',/in-bottom-2/)
 await expect(editor.getByRole('button',{name:'Проверить изменения (1)'})).toBeVisible()
 await expect(editor.getByRole('button',{name:'Перенести конец стрелки'})).toBeVisible()
 // A draft endpoint move may never create a second persisted API flow.
 const persisted=(await (await page.request.get('http://127.0.0.1:8001/api/flows')).json()) as Array<{source_id:string;target_id:string}>
 expect(persisted.filter(f=>f.source_id===source.id&&f.target_id===target.id)).toHaveLength(0)
})

test('three grouped saved flows require a specific record then allow its endpoint drag',async({page})=>{
 const {system,source,target}=await seed(page)
 const extraResponse=await page.request.post('http://127.0.0.1:8001/api/infra',{
  data:{system_id:system,name:'Alternative VM',kind:'vm'}
 })
 expect(extraResponse.status()).toBe(201)
 const extra=(await extraResponse.json()) as {id:string}
 for(const name of ['Flow A','Flow B','Flow C']){
  const response=await page.request.post('http://127.0.0.1:8001/api/flows',{
   data:{source_id:source.id,target_id:target.id,name,protocol:'HTTPS',port:'443'}
  })
  expect(response.status()).toBe(201)
 }
 const editor=await openBoard(page,system)
 await expect(editor.locator('.react-flow__edge')).toHaveCount(1)
 await editor.getByRole('button',{name:'Выбрать поток 3 потока'}).click()
 const dock=editor.getByRole('complementary',{name:'Свойства и изменения схемы'})
 const choices=dock.getByRole('region',{name:'Потоки выбранной стрелки'})
 await expect(choices.getByRole('button')).toHaveCount(3)
 await expect(choices).toContainText('Выберите нужную связь')
 await expect(editor.getByRole('button',{name:'Перенести конец стрелки'})).toHaveCount(0)
 await choices.getByRole('button',{name:/Flow B/}).click()
 const grip=editor.getByRole('button',{name:'Перенести конец стрелки'})
 await expect(grip).toBeVisible()
 await drag(page,grip,editor.locator('.react-flow__node[data-id="'+extra.id+'"] [data-anchor="in-bottom-2"]'))
 await expect(editor.locator('.react-flow__edge')).toHaveCount(2)
 await expect(editor.getByRole('button',{name:'Проверить изменения (1)'})).toBeVisible()
 await expect(editor.getByRole('button',{name:'Перенести конец стрелки'})).toBeVisible()
})

for(const horizontal of [true,false]){
 test('reciprocal flows on matching '+(horizontal?'side':'top and bottom')+' ports stay distinguishable',async({page})=>{
  const {system,source,target}=await seed(page)
  const create=async(from:string,to:string,name:string,port:string)=>{
   const r=await page.request.post('http://127.0.0.1:8001/api/flows',{
    data:{source_id:from,target_id:to,name,protocol:'HTTPS',port}
   })
   expect(r.status()).toBe(201)
   return (await r.json()).id as string
  }
  const sent=await create(source.id,target.id,'Запрос к сервису','443')
  const reply=await create(target.id,source.id,'Обратное уведомление','8443')
  const forwardSide=horizontal?'right':'bottom',reverseSide=horizontal?'left':'top'
  const pair=(out:string,entry:string)=>({source_handle:'out-'+out+'-1',target_handle:'in-'+entry+'-1'})
  const layout=await page.request.put('http://127.0.0.1:8001/api/board/layout/'+system,{
   data:{positions:{[source.id]:{x:70,y:160},[target.id]:horizontal?{x:475,y:160}:{x:70,y:470}},
    flow_anchors:{[sent]:pair(forwardSide,reverseSide),[reply]:pair(reverseSide,forwardSide)}}
  })
  expect(layout.ok()).toBeTruthy()
  const assertGeometry=async(canvas:import('@playwright/test').Locator)=>{
   await expect(canvas.locator('.react-flow__edge')).toHaveCount(2)
   await expect(canvas.locator('.reciprocalEdgeLabel')).toHaveCount(2)
   await expect.poll(()=>canvas.evaluate((root,isHorizontal)=>{
    const [a,b]=[...root.querySelectorAll('.reciprocalEdgeLabel')].map(el=>el.getBoundingClientRect())
    const [first,second]=[...root.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].map(path=>{
     const matrix=path.getScreenCTM()
     return matrix?path.getPointAtLength(path.getTotalLength()/2).matrixTransform(matrix):null
    })
    if(!a?.width||!b?.width||!first||!second)return false
    const captionsOverlap=a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y
    const laneGap=isHorizontal?Math.abs(first.y-second.y):Math.abs(first.x-second.x)
    return !captionsOverlap&&laneGap>8
   },horizontal)).toBe(true)
  }
  const editor=await openBoard(page,system)
  await assertGeometry(editor)
  for(const [name,port] of [['Запрос к сервису','443'],['Обратное уведомление','8443']]){
   await editor.getByRole('button',{name:'Выбрать поток '+name,exact:true}).click()
   const form=editor.getByRole('form',{name:'Редактирование существующего потока'})
   await expect(form.getByRole('textbox',{name:'Порт',exact:true})).toHaveValue(port)
  }
  await page.getByRole('button',{name:'Завершить редактирование'}).click()
  await assertGeometry(page.locator('.miniArchitecture[data-active-graph="infrastructure"]'))
 })
}

test('dense board keeps side attachments and separate reciprocal lanes',async({page})=>{
 const {system,source,target}=await seed(page)
 const positions:Record<string,{x:number;y:number}>={[source.id]:{x:80,y:100},[target.id]:{x:650,y:100}}
 // Distinct x/y rails from the extra cards exceed the visibility graph cap;
 // they sit below the two selected VMs so the corridor itself is clear.
 for(let index=0;index<26;index++){
  const r=await page.request.post('http://127.0.0.1:8001/api/infra',{
   data:{system_id:system,kind:'vm',name:'Extra component '+index}
  })
  expect(r.status()).toBe(201)
  positions[(await r.json()).id]={x:80+index%4*275+index*3,y:400+Math.floor(index/4)*150+index*5}
 }
 const create=async(from:string,to:string,port:string)=>{
  const r=await page.request.post('http://127.0.0.1:8001/api/flows',{
   data:{source_id:from,target_id:to,name:'Crowded diagram flow '+port,protocol:'HTTPS',port}
  })
  expect(r.status()).toBe(201)
  return (await r.json()).id as string
 }
 const sent=await create(source.id,target.id,'443')
 const reply=await create(target.id,source.id,'8443')
 const writeLayout=()=>page.request.put('http://127.0.0.1:8001/api/board/layout/'+system,{data:{positions,flow_anchors:{
  [sent]:{source_handle:'out-right-1',target_handle:'in-left-1'},
  [reply]:{source_handle:'out-left-1',target_handle:'in-right-1'}
 }}})
 expect((await writeLayout()).ok()).toBeTruthy()
 const assertPaths=async(canvas:import('@playwright/test').Locator,lanesExpected=true)=>{
  await expect(canvas.locator('.react-flow__node')).toHaveCount(28)
  await expect(canvas.locator('.react-flow__edge')).toHaveCount(2)
  await expect.poll(()=>canvas.evaluate(root=>{
   const ends=[...root.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].map(path=>{
    const length=path.getTotalLength()
    const first=path.getPointAtLength(0),next=path.getPointAtLength(5)
    const last=path.getPointAtLength(length),previous=path.getPointAtLength(length-5)
    const direction=Math.sign(last.x-first.x)
    return {
     departure:direction*(next.x-first.x)>4&&Math.abs(next.y-first.y)<.01,
     arrival:direction*(last.x-previous.x)>4&&Math.abs(last.y-previous.y)<.01,
     midpointY:path.getPointAtLength(length/2).y
    }
   })
   return {sideAttachments:ends.every(e=>e.departure&&e.arrival),
    distinctLanes:ends.length===2&&Math.abs(ends[0].midpointY-ends[1].midpointY)>10}
  })).toMatchObject({sideAttachments:true,...(lanesExpected?{distinctLanes:true}:{})})
 }
 const editor=await openBoard(page,system)
 await assertPaths(editor)
 await page.getByRole('button',{name:'Завершить редактирование'}).click()
 await assertPaths(page.locator('.miniArchitecture[data-active-graph="infrastructure"]'))

 // Block both straight corridors so the emergency router must retain the selected sides.
 const blocker=Object.keys(positions)[2]
 positions[blocker]={x:375,y:90}
 expect((await writeLayout()).ok()).toBeTruthy()
 await assertPaths(await openBoard(page,system),false)
})
