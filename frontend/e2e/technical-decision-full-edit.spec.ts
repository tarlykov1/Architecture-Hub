import {readFile} from 'node:fs/promises'
import {test,expect, type Page, type APIRequestContext, type Dialog} from '@playwright/test'

const api='http://127.0.0.1:8001/api'
type Vm={id:string;system_id:string;kind:string;name:string;x:number;y:number;description?:string;environment?:string}
type Flow={id:string;name:string;source_id:string;target_id:string;protocol:string;port:string;security?:string;data_description?:string;schedule?:string;verification?:string}
type Decision={id:string;revision:number;title:string;proposed_vms:Vm[];proposed_flows:Flow[]}
async function build(request:APIRequestContext, name:string,withFlow=false){
  const title='QA-WORK-'+name+'-'+Date.now()+'-'+Math.random().toString(36).slice(2,7)
  const system=await request.post(api+'/objects',{data:{kind:'system',name:title}})
  expect(system.status()).toBe(201)
  const systemId=(await system.json()).id as string
  const live=await request.post(api+'/infra',{data:{kind:'vm',name:'QA-WORK-Live',system_id:systemId}})
  expect(live.status()).toBe(201)
  const liveId=(await live.json()).id as string
  const decision=await request.post(api+'/technical-decisions',{data:{title,system_id:systemId}})
  expect(decision.status()).toBe(201)
  const original=await decision.json() as Decision
  const vm:Vm={id:crypto.randomUUID(),name:'QA-WORK-Proposed',kind:'vm',system_id:systemId,x:305,y:140}
  const flow:Flow={id:crypto.randomUUID(),name:'QA-WORK-ExistingDraft',source_id:liveId,target_id:vm.id,protocol:'HTTPS',port:'443'}
  const url=api+'/technical-decisions/'+original.id
  const saved=await request.put(url,{data:{
    title,expected_revision:original.revision,proposed_vms:[vm],proposed_flows:withFlow?[flow]:[]
  }})
  expect(saved.status(),await saved.text()).toBe(200)
  return {title,url,vm,liveId,flow}
}
async function open(page:Page,title:string){
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  await page.getByRole('button',{name:'Открыть схему'}).click()
}

test('QA-WORK: VM passport editing, project-only undo/redo and reload',async({page,request})=>{
  const {title,url,vm}=await build(request,'VMPassport',true)
  await open(page,title)
  const node=page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`)
  await node.click()
  const passport=page.getByRole('region',{name:'Паспорт выбранной ВМ'})
  await expect(passport).toBeVisible()
  await passport.getByRole('textbox',{name:'Имя проектируемой ВМ'}).fill('QA-WORK-EditedVM')
  await passport.getByRole('combobox',{name:'Тип проектируемой ВМ'}).selectOption('server')
  await passport.getByRole('textbox',{name:'Среда проектируемой ВМ'}).fill('test')
  await passport.getByRole('textbox',{name:'Описание проектируемой ВМ'}).fill('New API service')
  await passport.getByRole('button',{name:'Сохранить свойства ВМ'}).click()
  await expect.poll(async()=>{
    const data=await (await request.get(url)).json() as Decision
    return data.proposed_vms[0].name
  }).toBe('QA-WORK-EditedVM')
  let data=await (await request.get(url)).json() as Decision
  expect(data.proposed_vms[0]).toMatchObject({kind:'server',environment:'test',description:'New API service'})
  expect(data.proposed_flows).toHaveLength(1)
  const undo=page.getByRole('button',{name:'Отменить изменение черновика'})
  const redo=page.getByRole('button',{name:'Повторить изменение черновика'})
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).proposed_vms[0].name).toBe(vm.name)
  await redo.click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).proposed_vms[0].name).toBe('QA-WORK-EditedVM')
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await page.getByRole('button',{name:'Открыть схему'}).click()
  await expect(page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`)).toContainText('QA-WORK-EditedVM')
  data=await (await request.get(url)).json() as Decision
  expect(data.proposed_flows[0].target_id).toBe(vm.id)
})

test('QA-WORK: proposed flow security, data and schedule are persisted, previewed and undoable',async({page,request})=>{
  const {title,url,vm,liveId}=await build(request,'FlowContract')
  await open(page,title)
  await page.getByRole('toolbar',{name:'Инструменты решения'}).getByRole('button',{name:'＋ Поток'}).click()
  await page.getByRole('textbox',{name:'Название потока'}).fill('QA-WORK-FullFlow')
  await page.getByRole('combobox',{name:'Источник',exact:true}).selectOption(liveId)
  await page.getByRole('combobox',{name:'Получатель',exact:true}).selectOption(vm.id)
  await page.getByRole('textbox',{name:'Протокол'}).fill('HTTPS')
  await page.getByRole('textbox',{name:'Порт'}).fill('443')
  await page.getByRole('textbox',{name:'Данные проектируемого потока'}).fill('Employee reference identifiers')
  await page.getByRole('textbox',{name:'Защита проектируемого потока'}).fill('mTLS')
  await page.getByRole('textbox',{name:'Периодичность проектируемого потока'}).fill('every 5 minutes')
  await page.getByRole('combobox',{name:'Достоверность проектируемого потока'}).selectOption('assumed')
  await page.getByRole('button',{name:'Добавить в черновик'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).proposed_flows.length).toBe(1)
  let data=await (await request.get(url)).json() as Decision
  expect(data.proposed_flows[0]).toMatchObject({
    name:'QA-WORK-FullFlow',source_id:liveId,target_id:vm.id,
    security:'mTLS',data_description:'Employee reference identifiers',
    schedule:'every 5 minutes',verification:'assumed'
  })
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  const diff=page.getByRole('region',{name:'Изменения технического решения'})
  await expect(diff).toContainText('QA-WORK-FullFlow')
  await expect(diff).toContainText('mTLS')
  await page.getByRole('button',{name:'Отменить изменение черновика'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).proposed_flows.length).toBe(0)
  await page.getByRole('button',{name:'Повторить изменение черновика'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).proposed_flows.length).toBe(1)
  data=await (await request.get(url)).json() as Decision
  expect(data.proposed_flows[0].security).toBe('mTLS')
})

test('QA-WORK: context menu deletes only proposed VM and unsaved form cannot silently disappear',async({page,request})=>{
  const {title,url,vm,liveId}=await build(request,'ContextMenu',true)
  await open(page,title)
  const proposed=page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`)
  const live=page.locator(`.decisionCanvas .react-flow__node[data-id="${liveId}"]`)
  await live.click({button:'right'})
  const menu=page.getByRole('menu',{name:'Действия с объектом'})
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem',{name:'Удалить проектируемую ВМ'})).toHaveCount(0)
  await menu.getByRole('menuitem',{name:'Закрыть меню'}).click()
  await proposed.click()
  const name=page.getByRole('textbox',{name:'Имя проектируемой ВМ'})
  await name.fill('QA-WORK-UnsavedName')
  page.once('dialog',async dialog=>{expect(dialog.message()).toContain('несохранённые');await dialog.dismiss()})
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(name).toHaveValue('QA-WORK-UnsavedName')
  page.once('dialog',async dialog=>{await dialog.accept()})
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(page.getByRole('region',{name:'Изменения технического решения'})).toBeVisible()
  expect(((await (await request.get(url)).json()) as Decision).proposed_vms[0].name).toBe(vm.name)
  await proposed.click({button:'right'})
  await expect(menu.getByRole('menuitem',{name:'Удалить проектируемую ВМ'})).toBeVisible()
  page.once('dialog',async dialog=>{await dialog.accept()})
  await menu.getByRole('menuitem',{name:'Удалить проектируемую ВМ'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).proposed_vms.length).toBe(0)
  const data=await (await request.get(url)).json() as Decision
  expect(data.proposed_flows).toHaveLength(0)
  expect((await (await request.get(api+'/infra')).json() as {id:string}[]).some(vm=>vm.id===liveId)).toBe(true)
})

test('QA-WORK: versioned Markdown decision document includes linked systems, VM and data contract',async({page,request})=>{
  const {title,url,vm,liveId}=await build(request,'Document',true)
  const decision=await (await request.get(url)).json() as Decision
  const updated=await request.put(url,{data:{
    title,expected_revision:decision.revision,
    proposed_vms:[{...vm,environment:'prod',description:'Managed web service'}],
    proposed_flows:[{...decision.proposed_flows[0],security:'TLS',data_description:'Reference identifiers',schedule:'daily'}],
  }})
  expect(updated.status(),await updated.text()).toBe(200)
  await open(page,title)
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  const downloadWait=page.waitForEvent('download')
  await page.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const download=await downloadWait
  expect(download.suggestedFilename()).toMatch(/^ArchitectureHub_.*\.md$/)
  const file=await download.path()
  expect(file).toBeTruthy()
  const markdown=await readFile(file!,'utf8')
  expect(markdown).toContain('# '+title)
  expect(markdown).toContain('Managed web service')
  expect(markdown).toContain('Reference identifiers')
  expect(markdown).toContain('TLS')
  expect(markdown).toContain(vm.name)
  expect(markdown).toContain('QA-WORK-ExistingDraft')
  expect(markdown).toContain('Не подтверждает фактическое внедрение')
  expect(((await (await request.get(api+'/flows')).json()) as {id:string}[]).some(flow=>flow.id===decision.proposed_flows[0].id)).toBe(false)
  expect(((await (await request.get(api+'/infra')).json()) as {id:string}[]).some(item=>item.id===liveId)).toBe(true)
})


test('QA-WORK: technical decision editor stays usable on a 390px viewport',async({page,request})=>{
  await page.setViewportSize({width:390,height:844})
  const {title,vm}=await build(request,'Mobile')
  await open(page,title)
  const drawing=page.locator('.decisionCanvas')
  const toolbar=page.getByRole('toolbar',{name:'Инструменты решения'})
  await expect(drawing).toBeVisible()
  await expect(toolbar).toBeVisible()
  await expect(toolbar.getByRole('button',{name:'＋ ВМ'})).toBeVisible()
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(page.getByRole('region',{name:'Изменения технического решения'})).toContainText(vm.name)
  const width=await page.evaluate(()=>document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(392)
  await page.getByRole('button',{name:'Состав',exact:true}).click()
  await expect(page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`)).toBeVisible()
})

test('mixed VM placement persists in a proposal and rejects a missing host atomically',async({page,request})=>{
  const {title,url,vm,liveId}=await build(request,'MixedPlacement')
  await open(page,title)
  await page.getByRole('button',{name:'Компонент',exact:true}).click()
  await page.getByLabel('Название компонента').fill('QA-WORK-Queue')
  await page.getByLabel('Тип новой ВМ').selectOption('queue')
  await page.getByLabel('Размещение',{exact:true}).selectOption(vm.id)
  await page.getByRole('button',{name:'Добавить в черновик'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()).proposed_vms.length)).toBe(2)
  const saved=await (await request.get(url)).json()
  const queue=saved.proposed_vms.find((item:Vm)=>item.kind==='queue')
  expect(queue.parent_id).toBe(vm.id)
  for(const [parent,expected] of [[queue.id,422],[crypto.randomUUID(),422],[liveId,200]] as const){
    const change=await request.put(url,{data:{
      title,expected_revision:saved.revision,proposed_vms:[vm,{...queue,parent_id:parent}]
    }})
    expect(change.status(),await change.text()).toBe(expected)
  }
  expect((await (await request.get(api+'/infra')).json()).some((item:Vm)=>item.id===queue.id)).toBeFalsy()
})

test('QA-WORK: select tool asks before discarding a new flow form',async({page,request})=>{
  const {title,url}=await build(request,'SelectDraftGuard')
  await open(page,title)
  const before=await (await request.get(url)).json() as Decision
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())})
  const toolbar=page.getByRole('toolbar',{name:'Инструменты решения'})
  await toolbar.getByRole('button',{name:'＋ Поток'}).click()
  const name=page.getByRole('textbox',{name:'Название потока'})
  await name.fill('QA-WORK-UnsavedFlow')
  const select=toolbar.getByRole('button',{name:'Выбрать объект',exact:true})
  await decideDiscard(page,()=>select.click(),false)
  await expect(name).toHaveValue('QA-WORK-UnsavedFlow')
  expect(((await (await request.get(url)).json()) as Decision).revision).toBe(before.revision)
  await decideDiscard(page,()=>select.click(),true)
  await expect(name).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Состав',exact:true})).toHaveAttribute('aria-pressed','true')
  expect(((await (await request.get(url)).json()) as Decision).revision).toBe(before.revision)
  expect(writes).toEqual([])
})

async function decideDiscard(page:Page,action:()=>Promise<void>,accept:boolean){
  const messages:string[]=[]
  const handle=async(dialog:Dialog)=>{
    messages.push(dialog.message())
    await (accept?dialog.accept():dialog.dismiss())
  }
  page.on('dialog',handle)
  try{await action()}finally{page.off('dialog',handle)}
  expect(messages).toEqual(['Отбросить несохранённые изменения?'])
}

for(const target of ['vm','flow'] as const)test('QA-WORK: context plan for '+target+' asks before discarding VM properties',async({page,request})=>{
  const {title,url,vm,liveId}=await build(request,'ContextDraftGuard-'+target,true)
  const before=await (await request.get(url)).json() as Decision
  let baselineFlow=''
  if(target==='flow'){
    const record=await (await request.get(api+'/infra')).json() as Vm[]
    const system_id=record.find(item=>item.id===liveId)!.system_id
    const extra=await request.post(api+'/infra',{data:{kind:'vm',name:'QA-WORK-ExistingPeer',system_id}})
    expect(extra.status()).toBe(201)
    const flow=await request.post(api+'/flows',{data:{
      name:'QA-WORK-BaselineFlow',source_id:liveId,target_id:(await extra.json()).id,protocol:'HTTPS',port:'443',
    }})
    expect(flow.status(),await flow.text()).toBe(201)
    baselineFlow=(await flow.json()).id
  }
  await open(page,title)
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())})
  const node=(id:string)=>page.locator(`.decisionCanvas .react-flow__node[data-id="${id}"]`)
  await node(vm.id).click()
  const form=page.getByRole('region',{name:'Паспорт выбранной ВМ'})
  await form.getByRole('textbox',{name:'Имя проектируемой ВМ'}).fill('QA-WORK-UnsavedVM')
  const menu=page.getByRole('menu',{name:'Действия с объектом'})
  const plan=menu.getByRole('menuitem',{name:target==='vm'?'Запланировать изменение ВМ':'Запланировать изменение потока'})
  const openMenu=async()=>{
    if(target==='vm'){await node(liveId).click({button:'right'});return}
    const group=page.locator(`.decisionCanvas .react-flow__edge[data-id="${baselineFlow}"]`)
    const edge=group.locator('.react-flow__edge-path')
    // The canvas refits asynchronously after its nodes are measured. Resolve
    // a real pointer target on the exact edge again if it moves before click.
    await expect(async()=>{
      if(await plan.isVisible())return
      const point=await edge.evaluate((element:SVGPathElement)=>{
        const matrix=element.getScreenCTM()
        const length=element.getTotalLength()
        const parent=element.closest('.react-flow__edge')
        if(!matrix||!parent||!length)return null
        for(const fraction of [0.5,0.4,0.6,0.3,0.7]){
          const {x,y}=element.getPointAtLength(length*fraction).matrixTransform(matrix)
          if(document.elementFromPoint(x,y)?.closest('.react-flow__edge')===parent)return {x,y}
        }
        return null
      },undefined,{timeout:750})
      expect(point,'A reachable point on the exact live flow').not.toBeNull()
      await page.mouse.click(point!.x,point!.y,{button:'right'})
      await expect(plan).toBeVisible({timeout:350})
    }).toPass({timeout:7000})
  }
  await openMenu()
  await decideDiscard(page,()=>plan.click(),false)
  await expect(form).toBeVisible()
  await expect(form.getByRole('textbox',{name:'Имя проектируемой ВМ'})).toHaveValue('QA-WORK-UnsavedVM')
  expect(((await (await request.get(url)).json()) as Decision).revision).toBe(before.revision)
  await expect(plan).toBeVisible()
  await decideDiscard(page,()=>plan.click(),true)
  await expect(menu).toHaveCount(0)
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('region',{name:'Изменения технического решения'})).toBeVisible()
  await expect(page.getByRole('combobox',{name:'Действующий объект для изменения'})).toHaveValue(target==='vm'?liveId:baselineFlow)
  expect(((await (await request.get(url)).json()) as Decision).revision).toBe(before.revision)
  expect(writes).toEqual([])
})

test('QA-WORK: verification alone is an unsaved change in a new flow',async({page,request})=>{
  const {title,url}=await build(request,'VerificationOnly')
  await open(page,title)
  const before=await (await request.get(url)).json() as Decision
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())})
  const toolbar=page.getByRole('toolbar',{name:'Инструменты решения'})
  const select=toolbar.getByRole('button',{name:'Выбрать объект',exact:true})
  const verification=page.getByRole('combobox',{name:'Достоверность проектируемого потока'})
  await toolbar.getByRole('button',{name:'＋ Поток'}).click()
  await expect(verification).toHaveValue('draft')
  await verification.selectOption('assumed')
  await decideDiscard(page,()=>select.click(),false)
  await expect(verification).toHaveValue('assumed')
  await decideDiscard(page,()=>select.click(),true)
  await expect(verification).toHaveCount(0)
  expect(writes).toEqual([])
  expect(await (await request.get(url)).json()).toEqual(before)
})

for(const withHost of [false,true])test('QA-WORK: component opening values are not edits, selected host '+withHost,async({page,request})=>{
  const {title,url,liveId,vm}=await build(request,'ComponentDefaults-'+withHost)
  await open(page,title)
  const before=await (await request.get(url)).json() as Decision
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())})
  const openComponent=async()=>{
    if(withHost)await page.locator(`.decisionCanvas .react-flow__node[data-id="${liveId}"]`).click()
    await page.getByRole('button',{name:'Компонент',exact:true}).click()
    await expect(page.getByRole('combobox',{name:'Тип новой ВМ'})).toHaveValue('application')
  }
  const select=page.getByRole('button',{name:'Выбрать объект',exact:true})
  const placement=page.getByRole('combobox',{name:'Размещение',exact:true})
  const noDiscard=async()=>{
    const messages:string[]=[]
    const handle=async(dialog:Dialog)=>{messages.push(dialog.message());await dialog.dismiss()}
    page.on('dialog',handle)
    try{await select.click()}finally{page.off('dialog',handle)}
    expect(messages).toEqual([])
    await expect(placement).toHaveCount(0)
  }
  const openingParent=withHost?liveId:''
  await openComponent()
  await expect(placement).toHaveValue(openingParent)
  await noDiscard()
  await openComponent()
  await placement.selectOption(vm.id)
  await decideDiscard(page,()=>select.click(),false)
  await expect(placement).toHaveValue(vm.id)
  await placement.selectOption(openingParent)
  await noDiscard()
  expect(writes).toEqual([])
  expect(await (await request.get(url)).json()).toEqual(before)
})

test('QA-WORK: dragging a proposed VM cannot silently discard an unsaved flow',async({page,request})=>{
  const {title,url,vm}=await build(request,'DragDraftGuard',true)
  await open(page,title)
  const before=await (await request.get(url)).json() as Decision
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())})
  const node=page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`)
  await expect(node).toHaveClass(/draggable/)
  const initialTransform=await node.evaluate(el=>(el as HTMLElement).style.transform)
  await page.getByRole('button',{name:'＋ Поток'}).click()
  const flowName=page.getByRole('textbox',{name:'Название потока'})
  await flowName.fill('QA-WORK-Unsubmitted')
  const drag=async()=>{
    const box=await node.boundingBox()
    expect(box).not.toBeNull()
    const x=box!.x+box!.width/2
    const y=box!.y+box!.height/2
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+145,y+57,{steps:14})
    await page.mouse.up()
  }
  await decideDiscard(page,drag,false)
  await expect(flowName).toHaveValue('QA-WORK-Unsubmitted')
  await expect.poll(()=>node.evaluate(el=>(el as HTMLElement).style.transform)).toBe(initialTransform)
  expect(writes).toEqual([])
  expect(await (await request.get(url)).json()).toEqual(before)
  await decideDiscard(page,drag,true)
  await expect(flowName).toHaveCount(0)
  const after=await (await request.get(url)).json() as Decision
  expect(after.revision).toBe(before.revision+1)
  expect(after.proposed_vms[0].x).toBeGreaterThan(before.proposed_vms[0].x+20)
  expect(after.proposed_vms[0].y).toBeGreaterThan(before.proposed_vms[0].y+10)
  expect(after.proposed_vms[0]).toMatchObject({id:vm.id,name:vm.name})
  expect(after.proposed_flows).toEqual(before.proposed_flows)
  expect(writes).toHaveLength(1)
})

test('QA-WORK: toolbar and keyboard history respect an unrelated unsaved flow',async({page,request})=>{
  const {title,url,vm}=await build(request,'HistoryDraftGuard',true)
  await open(page,title)
  const original=await (await request.get(url)).json() as Decision
  await page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`).click()
  await page.getByRole('textbox',{name:'Имя проектируемой ВМ'}).fill('QA-WORK-RecordedName')
  await page.getByRole('button',{name:'Сохранить свойства ВМ'}).click()
  const undo=page.getByRole('button',{name:'Отменить изменение черновика',exact:true})
  const redo=page.getByRole('button',{name:'Повторить изменение черновика',exact:true})
  await expect(undo).toBeEnabled()
  const before=await (await request.get(url)).json() as Decision
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT')writes.push(r.url())})
  const flowName=page.getByRole('textbox',{name:'Название потока'})
  const openDraft=async()=>{
    await page.getByRole('button',{name:'＋ Поток'}).click()
    await flowName.fill('QA-WORK-UnsubmittedHistory')
  }
  await openDraft()
  await decideDiscard(page,()=>undo.click(),false)
  await expect(flowName).toHaveValue('QA-WORK-UnsubmittedHistory')
  expect(writes).toEqual([])
  expect(await (await request.get(url)).json()).toEqual(before)
  await decideDiscard(page,()=>undo.click(),true)
  await expect(flowName).toHaveCount(0)
  await expect(redo).toBeEnabled()
  const undone=await (await request.get(url)).json() as Decision
  expect(undone.revision).toBe(before.revision+1)
  expect(undone.proposed_vms).toEqual(original.proposed_vms)
  expect(undone.proposed_flows).toEqual(original.proposed_flows)

  await openDraft()
  await redo.focus()
  const shortcut=()=>page.keyboard.press('Control+Shift+Z')
  await decideDiscard(page,shortcut,false)
  await expect(flowName).toHaveValue('QA-WORK-UnsubmittedHistory')
  expect(writes).toHaveLength(1)
  expect(await (await request.get(url)).json()).toEqual(undone)
  await decideDiscard(page,shortcut,true)
  await expect(flowName).toHaveCount(0)
  const redone=await (await request.get(url)).json() as Decision
  expect(redone.revision).toBe(undone.revision+1)
  expect(redone.proposed_vms).toEqual(before.proposed_vms)
  expect(redone.proposed_flows).toEqual(before.proposed_flows)
  expect(writes).toHaveLength(2)
})

test('AH-05: plan a change to the selected IS and export the original and proposed values',async({page,request})=>{
  const title='QA-WORK-System change '+crypto.randomUUID()
  const make=async(path:string,data:object)=>{
    const response=await request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return await response.json()
  }
  const system=await make('/objects',{kind:'system',name:title+' original',description:'Original description'})
  const unrelated=await make('/objects',{kind:'system',name:title+' unrelated'})
  const decision=await make('/technical-decisions',{title,system_id:system.id})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const openChanges=async()=>{
    await page.goto('/decisions')
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByRole('button',{name:'Изменения',exact:true}).click()
  }
  await openChanges()
  const panel=page.getByRole('region',{name:'Изменения действующей архитектуры'})
  await panel.getByLabel('Тип изменяемого объекта').selectOption('system')
  const target=panel.getByLabel('Действующий объект для изменения')
  await expect(target).toHaveValue(system.id)
  await expect(target.locator('option[value="'+unrelated.id+'"]')).toHaveCount(0)
  await expect(panel.getByLabel('Планируемое действие').locator('option[value="remove"]')).toHaveCount(0)
  await expect(panel.getByLabel('Новое значение: Описание')).toHaveValue('Original description')
  const rename=title+' planned'
  await panel.getByLabel('Новое значение: Название').fill(rename)
  await panel.getByLabel('Новое значение: Описание').fill('Planned description')
  await panel.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect(panel.getByRole('cell',{name:'После: Название'})).toHaveText(rename)
  await expect(panel.getByRole('cell',{name:'После: Описание'})).toHaveText('Planned description')
  await expect(panel.getByRole('button',{name:'На схеме'})).toHaveCount(0)
  await openChanges()
  await expect(panel.getByRole('cell',{name:'После: Название'})).toHaveText(rename)
  const [file]=await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button',{name:'Скачать техническое решение (.md)'}).click(),
  ])
  const markdown=await readFile((await file.path())!,'utf8')
  expect(markdown).toContain('ИС · '+system.name)
  expect(markdown).toContain('| Original description | Planned description |')
  expect(markdown).toContain('| '+system.name+' | '+rename+' |')
  const record=await (await request.get(api+'/technical-decisions/'+decision.id)).json()
  expect(record.existing_changes).toHaveLength(1)
  expect(record.existing_changes[0]).toMatchObject({kind:'system',id:system.id,before:{name:system.name},after:{name:rename}})
  const registry=await (await request.get(api+'/objects')).json() as Array<{id:string}>
  expect(registry.find(row=>row.id===system.id)).toEqual(system)
  expect(registry.find(row=>row.id===unrelated.id)).toEqual(unrelated)
})

for(const width of [1440,390])test('QA-WORK: decision uses the eight common anchor choices and previews without writing at '+width,async({page,request})=>{
  await page.setViewportSize({width,height:900})
  const {title,url,vm,liveId,flow}=await build(request,'AnchorPreview',true)
  const before=await (await request.get(url)).json() as Decision
  const registryBefore=(await (await request.get(api+'/flows')).json() as {id:string;source_id:string;target_id:string}[])
    .filter(f=>f.source_id===liveId||f.target_id===liveId)
  await open(page,title)
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:flow.name,exact:true}).click()
  const source=inspector.getByRole('combobox',{name:'Точка выхода',exact:true})
  const target=inspector.getByRole('combobox',{name:'Точка входа',exact:true})
  await expect(source.locator('option')).toHaveCount(9)
  await expect(target.locator('option')).toHaveCount(9)
  const edge=page.locator('.decisionCanvas .react-flow__edge[data-id="'+flow.id+'"]')
  await expect(edge).toHaveAttribute('aria-label',/Несохранённый предварительный поток/)
  const path=edge.locator('.react-flow__edge-path')
  const originalPath=await path.getAttribute('d')
  await source.selectOption('out-top-2')
  await target.selectOption('in-bottom-1')
  await expect.poll(()=>path.getAttribute('d')).not.toBe(originalPath)
  await expect(inspector.getByText('На схеме показан предварительный маршрут стрелки.',{exact:false})).toBeVisible()
  expect((await (await request.get(url)).json() as Decision).revision).toBe(before.revision)
  expect((await (await request.get(url)).json() as Decision).proposed_flows).toEqual(before.proposed_flows)
  await inspector.getByRole('button',{name:'Поменять направление'}).click()
  await expect(source).toHaveValue('out-bottom-1')
  await expect(target).toHaveValue('in-top-2')
  await expect(inspector.getByRole('combobox',{name:'Источник',exact:true})).toHaveValue(vm.id)
  await expect(inspector.getByRole('combobox',{name:'Получатель',exact:true})).toHaveValue(liveId)
  await inspector.getByRole('button',{name:'Сохранить поток',exact:true}).click()
  const read=async()=>await (await request.get(url)).json() as Decision
  const expected={id:flow.id,source_id:vm.id,target_id:liveId,source_handle:'out-bottom-1',target_handle:'in-top-2'}
  await expect.poll(async()=>(await read()).proposed_flows[0]).toMatchObject(expected)
  await page.getByRole('button',{name:'Отменить изменение черновика'}).click()
  await expect.poll(async()=>(await read()).proposed_flows).toEqual(before.proposed_flows)
  await page.getByRole('button',{name:'Повторить изменение черновика'}).click()
  await expect.poll(async()=>(await read()).proposed_flows[0]).toMatchObject(expected)
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await page.getByRole('button',{name:'Открыть схему'}).click()
  await inspector.getByRole('button',{name:flow.name,exact:true}).click()
  await expect(source).toHaveValue('out-bottom-1')
  await expect(target).toHaveValue('in-top-2')
  await source.selectOption('out-left-2')
  page.once('dialog',dialog=>dialog.accept())
  await inspector.getByRole('button',{name:'Отмена',exact:true}).click()
  expect((await read()).proposed_flows[0]).toMatchObject(expected)
  expect((await (await request.get(api+'/flows')).json() as {id:string;source_id:string;target_id:string}[])
    .filter(f=>f.source_id===liveId||f.target_id===liveId)).toEqual(registryBefore)
})

for (const width of [1440,390]) test(`QA-WORK: restricted registry view and Markdown do not imply absence (${width}px)`,async({page,request})=>{
  await page.setViewportSize({width,height:844})
  const {title,url,vm}=await build(request,'ScopeExport'+width)
  const model=await (await request.get(url)).json()
  const profile={id:'qa-reader',role:'viewer',auth_kind:'named_user',permissions:{decisions:'read',systems:'read',business:'read'}}
  // The actual server filters snapshots in test_decision_staged_scope.py.
  // This separately verifies the rendering contract for its restricted DTO.
  await page.route('**/api/auth/me',route=>route.fulfill({json:profile}))
  await page.route('**/api/technical-decisions/'+model.id,route=>route.fulfill({json:{
    ...model,registry_scope_limited:true,existing_changes:[],existing_changes_count:0,
  }}))
  await open(page,title)
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  const changes=page.getByRole('region',{name:'Изменения технического решения'})
  await expect(changes).toContainText('Это не полный список.')
  await expect(changes).toContainText('В доступной области изменений действующих объектов нет.')
  await expect(changes).toContainText(vm.name)
  const wait=page.waitForEvent('download')
  await changes.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const download=await wait
  const markdown=await readFile((await download.path())!,'utf8')
  expect(markdown).toContain('это не полный список')
  expect(markdown).toContain('В доступной области изменений нет')
  expect(markdown).not.toContain('Изменения действующих объектов не запланированы')
  expect(markdown).toContain(vm.name)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
