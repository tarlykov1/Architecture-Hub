import {expect,test,type APIRequestContext,type Page} from '@playwright/test'

const api='http://127.0.0.1:8001/api'
type Decision={
  id:string;title:string;revision:number;status:string;base_changed:boolean
  existing_changes:Array<{kind:'vm'|'flow';id:string;action:'update'|'remove';before:Record<string,string>;after:Record<string,string>|null;fields:Record<string,string>}>
  proposed_vms:object[];proposed_flows:object[]
}

async function created(request:APIRequestContext, path:string, data:object){
  const result=await request.post(api+path,{data})
  expect(result.status(),await result.text()).toBe(201)
  return result.json() as Promise<{id:string;name:string;system_id?:string;source_id?:string;target_id?:string}>
}

async function setup(request:APIRequestContext){
  const suffix=Date.now()+'-'+Math.random().toString(36).slice(2,8)
  const system=await created(request,'/objects',{kind:'system',name:'QA-WORK-AH05-'+suffix})
  const remote=await created(request,'/objects',{kind:'system',name:'QA-WORK-External-'+suffix})
  const vm=await created(request,'/infra',{kind:'vm',name:'QA-WORK-Existing-'+suffix,system_id:system.id})
  const external=await created(request,'/infra',{kind:'vm',name:'QA-WORK-RemoteVM-'+suffix,system_id:remote.id})
  const flow=await created(request,'/flows',{
    name:'QA-WORK-ExistingFlow-'+suffix,source_id:vm.id,target_id:external.id,
    protocol:'HTTPS',port:'443',security:'TLS'
  })
  const title='QA-WORK-DecisionChange-'+suffix
  const decision=await created(request,'/technical-decisions',{title,system_id:system.id})
  const url=api+'/technical-decisions/'+decision.id
  return {title,system,vm,external,flow,decision,url}
}
async function open(page:Page,title:string){
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  const planner=inspector.getByRole('region',{name:'Изменения действующей архитектуры'})
  await expect(planner).toBeVisible()
  return {inspector,planner}
}

test('QA-WORK: edit existing VM and flow with visual diff, reload, undo, redo and review without CMDB mutation',async({page,request})=>{
  const {title,vm,flow,url}=await setup(request)
  const {inspector,planner}=await open(page,title)
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('vm')
  await planner.getByRole('combobox',{name:'Действующий объект для изменения'}).selectOption(vm.id)
  await planner.getByRole('textbox',{name:'Новое значение: Название'}).fill('QA-WORK-RenamedServer')
  await planner.getByRole('textbox',{name:'Новое значение: Описание'}).fill('Updated role proposed for review')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect.poll(async()=>{
    const d=await (await request.get(url)).json() as Decision
    return d.existing_changes.length
  }).toBe(1)
  await expect(planner).toContainText('QA-WORK-RenamedServer')

  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('flow')
  await planner.getByRole('combobox',{name:'Действующий объект для изменения'}).selectOption(flow.id)
  await planner.getByRole('textbox',{name:'Новое значение: Порт'}).fill('8443')
  await planner.getByRole('textbox',{name:'Новое значение: Защита'}).fill('mTLS')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).existing_changes.length).toBe(2)
  await expect(inspector).toContainText('8443')
  await expect(inspector).toContainText('mTLS')
  const activeFlow=(await (await request.get(api+'/flows')).json() as {id:string;port:string}[]).find(x=>x.id===flow.id)
  expect(activeFlow?.port).toBe('443')

  await planner.getByRole('button',{name:'На схеме'}).first().click()
  const node=page.locator(`.decisionCanvas .react-flow__node[data-id="${vm.id}"]`)
  await expect(node).toContainText('QA-WORK-RenamedServer')
  await expect(node).toContainText('Изменение')
  const undo=page.getByRole('button',{name:'Отменить изменение черновика'})
  await undo.click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).existing_changes.length).toBe(1)
  await page.getByRole('button',{name:'Повторить изменение черновика'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).existing_changes.length).toBe(2)
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await page.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(page.getByRole('region',{name:'Изменения действующей архитектуры'})).toContainText('8443')
  await page.getByRole('button',{name:'Состав',exact:true}).click()
  await inspector.getByRole('button',{name:'На согласование',exact:true}).click()
  await expect(page.locator('tr.current .decisionStatus')).toHaveText('На согласовании')
  const stored=await (await request.get(url)).json() as Decision
  expect(stored.status).toBe('in_review')
  expect(stored.base_changed).toBe(false)
  expect(stored.existing_changes.map(change=>change.action)).toEqual(['update','update'])
  expect((await (await request.get(api+'/infra')).json() as {id:string;name:string}[]).find(x=>x.id===vm.id)?.name).toBe(vm.name)
})

test('QA-WORK: proposed removals require dependencies, never delete live objects',async({page,request})=>{
  await page.setViewportSize({width:390,height:844})
  const {title,vm,flow,url}=await setup(request)
  const {planner}=await open(page,title)
  await planner.getByRole('combobox',{name:'Действующий объект для изменения'}).selectOption(vm.id)
  await planner.getByRole('combobox',{name:'Планируемое действие'}).selectOption('remove')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect(page.getByRole('alert')).toContainText('Stage deletion or rerouting of connected flows')
  const empty=await (await request.get(url)).json() as Decision
  expect(empty.existing_changes).toHaveLength(0)

  // The failed removal is intentionally still in the form. Explicitly discard
  // it before selecting the flow whose dependency must be removed first.
  page.once('dialog',dialog=>{
    expect(dialog.message()).toContain('несохранённые изменения')
    void dialog.accept()
  })
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('flow')
  await planner.getByRole('combobox',{name:'Действующий объект для изменения'}).selectOption(flow.id)
  await planner.getByRole('combobox',{name:'Планируемое действие'}).selectOption('remove')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).existing_changes.length).toBe(1)
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('vm')
  await planner.getByRole('combobox',{name:'Действующий объект для изменения'}).selectOption(vm.id)
  await planner.getByRole('combobox',{name:'Планируемое действие'}).selectOption('remove')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).existing_changes.length).toBe(2)
  const updated=await (await request.get(url)).json() as Decision
  expect(updated.existing_changes.map(c=>c.action)).toEqual(['remove','remove'])
  expect(updated.existing_changes.every(c=>c.after===null)).toBe(true)
  const liveVMs=await (await request.get(api+'/infra')).json() as {id:string}[]
  const liveFlows=await (await request.get(api+'/flows')).json() as {id:string}[]
  expect(liveVMs.some(x=>x.id===vm.id)).toBe(true)
  expect(liveFlows.some(x=>x.id===flow.id)).toBe(true)
  const width=await page.evaluate(()=>document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(392)
})

test('QA-WORK: technical decision Markdown exports staged existing changes and live records remain intact',async({page,request})=>{
  const {title,vm,flow,url}=await setup(request)
  const category=await created(request,'/business/categories',{name:'QA-WORK-ImpactArea-'+title})
  const process=await created(request,'/business/processes',{
    name:'QA-WORK-ImpactProcess-'+title,category_id:category.id
  })
  const processSave=await request.put(api+'/business/process-passports/'+process.id,{data:{
    expected_revision:0,steps:[{name:'QA-WORK-ImpactStep',flow_id:flow.id}]
  }})
  expect(processSave.status(),await processSave.text()).toBe(200)
  const scenario=await created(request,'/flow-scenarios',{
    name:'QA-WORK-ImpactScenario-'+title,
    process_id:process.id,steps:[{flow_id:flow.id}]
  })
  const row=await (await request.get(url)).json() as Decision
  const staged=await request.put(url,{data:{
    title,expected_revision:row.revision,existing_changes:[
      {kind:'vm',action:'update',id:vm.id,fields:{name:'QA-WORK-NewName'}},
      {kind:'flow',action:'remove',id:flow.id,fields:{}},
    ],
  }})
  expect(staged.status(),await staged.text()).toBe(200)
  const impact=(await staged.json() as Decision & {existing_changes:Array<{impacts:string[]}>}).existing_changes[1].impacts
  expect(impact.some(text=>text.includes(process.name))).toBe(true)
  expect(impact.some(text=>text.includes(scenario.name))).toBe(true)
  const comment = await request.post(url+'/comments', {data: {
    anchor_kind: 'flow', anchor_id: flow.id, body: 'Проверить | маршрут'
  }})
  expect(comment.ok(), await comment.text()).toBe(true)
  const {inspector}=await open(page,title)
  await expect(inspector.getByRole('note')).toContainText(process.name)
  await expect(inspector.getByRole('note')).toContainText(scenario.name)
  const downloadEvent=page.waitForEvent('download')
  await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const file=await downloadEvent
  const filename=file.suggestedFilename()
  expect(filename).toMatch(/^ArchitectureHub_.*\.md$/)
  const fs=await import('node:fs/promises')
  const markdown=await fs.readFile((await file.path())!,'utf8')
  expect(markdown).toContain('## Изменение действующей архитектуры')
  expect(markdown).toContain(process.name)
  expect(markdown).toContain(scenario.name)
  expect(markdown).toContain('QA-WORK-NewName')
  expect(markdown).toContain('Поток · '+flow.name+' · '+flow.id)
  expect(markdown).toContain('Проверить \\| маршрут')
  expect(markdown).toContain('Запланировано удаление')
  expect(markdown).toContain('Не подтверждает фактическое внедрение')
  expect((await (await request.get(api+'/flows')).json() as {id:string}[]).some(x=>x.id===flow.id)).toBe(true)
})


test('QA-WORK: unsaved existing-object changes survive dismissed tab navigation and rejected save',async({page,request})=>{
  const {title,flow,url}=await setup(request)
  const {inspector,planner}=await open(page,title)
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('flow')
  await planner.getByRole('combobox',{name:'Действующий объект для изменения'}).selectOption(flow.id)
  const port=planner.getByRole('textbox',{name:'Новое значение: Порт'})
  await port.fill('999999')
  page.once('dialog',dialog=>{
    expect(dialog.message()).toContain('несохранённые изменения')
    void dialog.dismiss()
  })
  await inspector.getByRole('button',{name:'Согласование',exact:true}).click()
  await expect(planner).toBeVisible()
  await expect(port).toHaveValue('999999')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect(inspector.getByRole('alert').last()).toContainText('Порт должен быть числом')
  await expect(port).toHaveValue('999999')
  expect(((await (await request.get(url)).json()) as Decision).existing_changes).toHaveLength(0)

  await port.fill('8443')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect.poll(async()=>((await (await request.get(url)).json()) as Decision).existing_changes.length).toBe(1)
  await expect(planner).toContainText('8443')
  await inspector.getByRole('button',{name:'Согласование',exact:true}).click()
  await expect(inspector.getByRole('region',{name:'Маршрут согласования'})).toBeVisible()
})

test('QA-WORK: an archived vote stays attached to its revision in the exported decision', async () => {
  const {buildTechnicalDecisionMarkdown} = await import('../src/technicalDecisionDocument')
  const markdown = buildTechnicalDecisionMarkdown({
    id: 'qa-export', title: 'QA-WORK', description: '', status: 'in_review',
    revision: 5, base_changed: false, proposed_vms: [], proposed_flows: [],
    required_services: ['engineer'], approvals: [], review_history: [{
      revision: 3, service: 'engineer', verdict: 'approved', actor_name: 'Инженер',
      created_at: '2026-11-21T10:00:00Z', note: 'Проверена первая версия'
    }], comments: [{
      anchor_kind: 'vm', anchor_id: 'removed-vm', body: 'Проверить адрес'
    }]
  }, 'QA-WORK', [])
  expect(markdown).toContain('| Инфраструктура | На рассмотрении |')
  expect(markdown).toContain('| 3 | Инфраструктура | Согласовано | Инженер | 2026-11-21T10:00:00Z | Проверена первая версия |')
  expect(markdown).toContain('| ВМ · removed-vm |')
})

test('QA-WORK: plan only description of shared NIC-linked segment, reload and export without registry writes',async({page,request})=>{
  const {title,vm,external,url}=await setup(request)
  const vlan=await created(request,'/networks',{kind:'vlan',name:'QA-WORK-linked-'+vm.id,description:'Описание в реестре'})
  const foreign=await created(request,'/networks',{kind:'vlan',name:'QA-WORK-other-'+external.id})
  const nic=await created(request,'/network-interfaces',{item_id:vm.id,name:'test local interface',vlan_id:vlan.id})
  await created(request,'/network-interfaces',{item_id:external.id,name:'test external interface',vlan_id:foreign.id})
  await created(request,'/network-interfaces',{item_id:external.id,name:'test shared interface',vlan_id:vlan.id})
  const {inspector,planner}=await open(page,title)
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('segment')
  const candidates=planner.getByRole('combobox',{name:'Действующий объект для изменения'})
  await expect(candidates.getByRole('option')).toHaveCount(2)
  await expect(candidates.locator('option[value="'+foreign.id+'"]')).toHaveCount(0)
  await candidates.selectOption(vlan.id)
  await expect(planner.getByRole('textbox',{name:'Новое значение: Описание'})).toHaveValue('Описание в реестре')
  await expect(planner.getByRole('option',{name:'Запланировать удаление'})).toHaveCount(0)
  await expect(planner.getByRole('textbox',{name:'Новое значение: Название'})).toHaveCount(0)
  await planner.getByRole('textbox',{name:'Новое значение: Описание'}).fill('Предлагаемое описание')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect(planner.getByRole('cell',{name:'После: Описание'})).toHaveText('Предлагаемое описание')
  const comment=await request.post(url+'/comments',{data:{anchor_kind:'segment',anchor_id:vlan.id,body:'Сверить описание'}})
  expect(comment.status(),await comment.text()).toBe(201)
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(planner).toContainText('Сетевой сегмент')
  await expect(planner).toContainText('Описание в реестре')
  await expect(planner).toContainText('Предлагаемое описание')
  const download=page.waitForEvent('download')
  await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const file=await download
  const fs=await import('node:fs/promises')
  const markdown=await fs.readFile((await file.path())!,'utf8')
  expect(markdown).toContain('Сетевой сегмент · '+vlan.name)
  expect(markdown).toContain('Описание | Описание в реестре | Предлагаемое описание')
  expect(markdown).toContain('Сегмент · '+vlan.name+' · '+vlan.id)
  expect((await (await request.get(api+'/networks')).json()).find((x:{id:string})=>x.id===vlan.id)).toEqual(vlan)
  expect((await (await request.get(api+'/network-interfaces')).json()).find((x:{id:string})=>x.id===nic.id)).toEqual(nic)
})

test('AH-05: propose a role on the selected system’s existing business-process link',async({page,request})=>{
  const {title,system,external,url}=await setup(request)
  const group=await created(request,'/business/categories',{name:'QA-BP-'+system.id})
  const process=await created(request,'/business/processes',{category_id:group.id,name:'Учёт заявок '+system.id})
  const own=await created(request,'/business/system-links',{system_id:system.id,process_id:process.id,role:'Поддержка'})
  const other=await created(request,'/business/system-links',{system_id:external.system_id,process_id:process.id,role:'Справочник'})
  const {inspector,planner}=await open(page,title)
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('business_link')
  const selector=planner.getByRole('combobox',{name:'Действующий объект для изменения'})
  await expect(selector.getByRole('option')).toHaveCount(2)
  await expect(selector.locator('option[value="'+other.id+'"]')).toHaveCount(0)
  await selector.selectOption(own.id)
  const role=planner.getByRole('textbox',{name:'Новое значение: Роль ИС в процессе'})
  await expect(role).toHaveValue('Поддержка')
  await expect(planner.getByRole('option',{name:'Запланировать удаление'})).toHaveCount(0)
  await role.fill('Система учёта')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  await expect(planner.getByRole('cell',{name:'После: Роль ИС в процессе'})).toHaveText('Система учёта')
  const comment=await request.post(url+'/comments',{data:{anchor_kind:'business_link',anchor_id:own.id,body:'Проверить назначение связи'}})
  expect(comment.status(),await comment.text()).toBe(201)
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(planner).toContainText('Поддержка')
  await expect(planner).toContainText('Система учёта')
  const event=page.waitForEvent('download')
  await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const file=await event
  const fs=await import('node:fs/promises')
  const markdown=await fs.readFile((await file.path())!,'utf8')
  expect(markdown).toContain('Роль ИС в процессе | Поддержка | Система учёта')
  expect(markdown).toContain('Связь ИС с БП · '+process.name+' · '+own.id)
  const links=(await (await request.get(api+'/business/system-links')).json()) as {id:string;role:string}[]
  expect(links.find(x=>x.id===own.id)?.role).toBe('Поддержка')
  expect(links.find(x=>x.id===other.id)?.role).toBe('Справочник')
})

for(const width of [1440,390])test('AH-05: new IS–business process link is only a decision proposal at '+width+'px',async({page,request})=>{
  const {title,system,url}=await setup(request)
  const category=await created(request,'/business/categories',{name:'QA-PROPOSAL-'+system.id})
  const process=await created(request,'/business/processes',{category_id:category.id,name:'QA Учет работ '+system.id})
  const existingProcess=await created(request,'/business/processes',{category_id:category.id,name:'QA Действующий процесс '+system.id})
  await created(request,'/business/system-links',{process_id:existingProcess.id,system_id:system.id,role:'Действующая роль'})
  const related=async()=>{
    const result=await request.get(api+'/business/system-links')
    expect(result.ok()).toBe(true)
    return (await result.json() as {system_id:string}[]).filter(link=>link.system_id===system.id)
  }
  const before=await related()
  await page.setViewportSize({width,height:900})
  const {inspector,planner}=await open(page,title)
  await planner.getByRole('combobox',{name:'Тип изменяемого объекта'}).selectOption('new_business_link')
  const target=planner.getByRole('combobox',{name:'Бизнес-процесс',exact:true})
  await expect(target.locator('option[value="'+existingProcess.id+'"]')).toHaveCount(0)
  await target.selectOption(process.id)
  await planner.getByRole('textbox',{name:'Новое значение: Роль ИС в процессе'}).fill('Система учёта')
  await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
  const plan=planner.getByRole('article').filter({hasText:process.name})
  await expect(plan).toContainText('Планируется создание')
  await expect(plan.getByRole('cell',{name:'После: Роль ИС в процессе'})).toHaveText('Система учёта')
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  await expect(plan).toBeVisible()
  expect(await related()).toEqual(before)
  const download=page.waitForEvent('download')
  await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
  const file=await download
  const fs=await import('node:fs/promises')
  const markdown=await fs.readFile((await file.path())!,'utf8')
  expect(markdown).toContain('Связь ИС с БП · '+process.name)
  expect(markdown).toContain('Запланировано создание | Роль ИС в процессе | — | Система учёта')
  const current=await (await request.get(url)).json()
  const submitted=await request.post(url+'/submit',{data:{expected_revision:current.revision}})
  expect(submitted.status(),await submitted.text()).toBe(200)
  expect((await submitted.json()).status).toBe('in_review')
  expect(await related()).toEqual(before)
})
