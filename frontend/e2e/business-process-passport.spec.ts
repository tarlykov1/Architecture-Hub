import {readFile} from 'node:fs/promises'
import {expect,test,type APIRequestContext,type Page} from '@playwright/test'

const api='http://127.0.0.1:8001/api'
async function created(request:APIRequestContext,route:string,data:object){
 const res=await request.post(api+route,{data})
 expect(res.status(),await res.text()).toBe(201)
 return res.json() as Promise<{id:string;name:string}>
}
async function setup(request:APIRequestContext){
 const suffix=Date.now().toString(36)+Math.random().toString(36).slice(2,8)
 const category=await created(request,'/business/categories',{name:'QA-WORK-ProcessArea-'+suffix})
 const main=await created(request,'/business/processes',{name:'QA-WORK-Employee-'+suffix,category_id:category.id})
 const parent=await created(request,'/business/processes',{name:'QA-WORK-People-'+suffix,category_id:category.id})
 const system=await created(request,'/objects',{name:'QA-WORK-HR-'+suffix,kind:'system'})
 const other=await created(request,'/objects',{name:'QA-WORK-Directory-'+suffix,kind:'system'})
 const vm=await created(request,'/infra',{name:'QA-WORK-HR-VM-'+suffix,kind:'vm',system_id:system.id})
 const vm2=await created(request,'/infra',{name:'QA-WORK-Directory-VM-'+suffix,kind:'vm',system_id:other.id})
 const flow=await created(request,'/flows',{name:'QA-WORK-EmployeeFlow-'+suffix,source_id:vm.id,target_id:vm2.id,protocol:'HTTPS',port:'443'})
 const attribute=await created(request,'/data-attributes',{code:'qa.work.proc.'+suffix,name:'Employee reference '+suffix,sensitivity:'internal'})
 return {suffix,category,main,parent,system,other,vm,vm2,flow,attribute}
}
async function open(page:Page,name:string){
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/')
 const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
 await nav.getByRole('button',{name:'Бизнес-процессы',exact:true}).click()
 const card=page.getByRole('row').filter({has:page.getByRole('button',{name,exact:true})})
 await expect(card).toBeVisible()
 await card.getByRole('button',{name,exact:true}).click()
 await page.getByRole('button',{name:'Паспорт и шаги'}).click()
 return page.getByRole('dialog',{name:'Паспорт бизнес-процесса'})
}

test('QA-WORK: business passport stores hierarchy, canonical references, step reorder and shared map',async({page,request})=>{
 const {main,parent,system,vm,flow,attribute}=await setup(request)
 const dlg=await open(page,main.name)
 await expect(dlg).toBeVisible()
 await dlg.getByRole('textbox',{name:'Владелец бизнес-процесса'}).fill('HR Owner')
 await dlg.getByRole('textbox',{name:'Участники бизнес-процесса'}).fill('HR, IT')
 await dlg.getByRole('textbox',{name:'Результат бизнес-процесса'}).fill('Employee access requested')
 await dlg.getByRole('combobox',{name:'Состояние бизнес-процесса'}).selectOption('active')
 await dlg.getByRole('combobox',{name:'Родительский бизнес-процесс'}).selectOption(parent.id)
 await dlg.getByRole('button',{name:'Добавить шаг'}).click()
 const step=dlg.locator('.businessStep').last()
 await step.getByRole('textbox',{name:'Название шага БП'}).fill('Receive HR request')
 await step.getByRole('textbox',{name:'Ответственный шага БП'}).fill('HR team')
 await step.getByRole('textbox',{name:'Вход шага БП'}).fill('Approved HR request')
 await step.getByRole('textbox',{name:'Выход шага БП'}).fill('Integration request')
 await step.getByRole('combobox',{name:'ИС шага БП'}).selectOption(system.id)
 await step.getByRole('combobox',{name:'Компонент шага БП'}).selectOption(vm.id)
 await step.getByRole('combobox',{name:'Поток шага БП'}).selectOption(flow.id)
 await step.getByText('Атрибуты данных').click()
 await step.getByRole('checkbox',{name:new RegExp(attribute.name)}).check()
 await dlg.getByRole('button',{name:'Сохранить паспорт'}).click()
 await expect(dlg.getByText('Паспорт сохранён · версия 1')).toBeVisible()
 const url=api+'/business/process-passports/'+main.id
 let saved=await (await request.get(url)).json() as {
   revision:number;parent_id:string;owner:string;steps:Array<{id:string;name:string;system_id:string;component_id:string;flow_id:string;attribute_ids:string[];position:number}>
 }
 expect(saved.revision).toBe(1)
 expect(saved.parent_id).toBe(parent.id)
 expect(saved.owner).toBe('HR Owner')
 expect(saved.steps[0]).toMatchObject({system_id:system.id,component_id:vm.id,flow_id:flow.id,attribute_ids:[attribute.id]})
 const firstId=saved.steps[0].id

 await dlg.getByRole('button',{name:'Добавить шаг'}).click()
 await dlg.getByRole('textbox',{name:'Название шага БП'}).fill('Confirm provisioning')
 await dlg.getByRole('button',{name:'Поднять шаг БП 2'}).click()
 await dlg.getByRole('button',{name:'Сохранить паспорт'}).click()
 await expect(dlg.getByText('Паспорт сохранён · версия 2')).toBeVisible()
 saved=await (await request.get(url)).json()
 expect(saved.steps).toHaveLength(2)
 expect(saved.steps[1].id).toBe(firstId)
 expect(saved.steps.map(x=>x.position)).toEqual([0,1])
 await dlg.getByRole('group',{name:'Представление шагов БП'}).getByRole('button',{name:'Схема'}).click()
 const map=dlg.getByRole('region',{name:'Схема шагов бизнес-процесса'})
 await expect(map).toContainText('Confirm provisioning')
 await expect(map).toContainText('Receive HR request')
 await dlg.getByRole('button',{name:'Закрыть паспорт БП'}).click()
 await page.reload()
 const card=page.getByRole('row').filter({has:page.getByRole('button',{name:main.name,exact:true})})
 await expect(card.locator('td').first()).toHaveCSS('padding-left','26px')
 const categoryRows=page.locator('.registrySplit tbody tr')
 const names=await categoryRows.locator('.entityName').allTextContents()
 expect(names.indexOf(parent.name)).toBeLessThan(names.indexOf(main.name))
 await card.getByRole('button',{name:main.name,exact:true}).click()
 await page.getByRole('button',{name:'Паспорт и шаги'}).click()
 const reopened=page.getByRole('dialog',{name:'Паспорт бизнес-процесса'})
 await expect(reopened.getByRole('textbox',{name:'Владелец бизнес-процесса'})).toHaveValue('HR Owner')
 await expect(reopened.getByText('Confirm provisioning')).toBeVisible()
 expect((await (await request.get(api+'/flows')).json() as {id:string}[]).some(x=>x.id===flow.id)).toBe(true)
 expect((await (await request.get(api+'/objects')).json() as {id:string}[]).some(x=>x.id===main.id)).toBe(false)
})

test('QA-WORK: no silent lost edits and stale-version conflict is shown on mobile',async({page,request})=>{
 await page.setViewportSize({width:390,height:844})
 const {main}=await setup(request)
 const dlg=await open(page,main.name)
 await dlg.getByRole('textbox',{name:'Владелец бизнес-процесса'}).fill('Unsaved Owner')
 page.once('dialog',async dialog=>{
   expect(dialog.message()).toContain('несохранённые изменения')
   await dialog.dismiss()
 })
 await dlg.getByRole('button',{name:'Закрыть паспорт БП'}).click()
 await expect(dlg).toBeVisible()
 await dlg.getByRole('button',{name:'Сохранить паспорт'}).click()
 await expect(dlg.getByText('Паспорт сохранён · версия 1')).toBeVisible()
 await dlg.getByRole('textbox',{name:'Владелец бизнес-процесса'}).fill('Edited locally')
 const external=await request.put(api+'/business/process-passports/'+main.id,{
   data:{expected_revision:1,owner:'Changed by another editor'}
 })
 expect(external.status(),await external.text()).toBe(200)
 await dlg.getByRole('button',{name:'Сохранить паспорт'}).click()
 await expect(dlg.getByRole('alert')).toContainText('При конфликте версий обновите данные')
 page.once('dialog',async dialog=>{
   expect(dialog.message()).toContain('Отбросить изменения')
   await dialog.accept()
 })
 await dlg.getByRole('button',{name:'Обновить данные'}).click()
 await expect(dlg.getByRole('textbox',{name:'Владелец бизнес-процесса'})).toHaveValue('Changed by another editor')
 const width=await page.evaluate(()=>document.documentElement.scrollWidth)
 expect(width).toBeLessThanOrEqual(392)
})


test('QA-WORK: business-process matrices and versioned Markdown export use canonical architecture',async({page,request})=>{
 const {main,system,vm,flow,attribute}=await setup(request)
 const url=api+'/business/process-passports/'+main.id
 const saved=await request.put(url,{data:{
   expected_revision:0,owner:'Architecture owner',status:'active',
   steps:[{
     name:'Transfer identifiers',
     description:'Only identifier definitions, not personal data',
     system_id:system.id,component_id:vm.id,flow_id:flow.id,
     attribute_ids:[attribute.id],responsible:'Integration team',
     input:'Approved reference',output:'Provisioning request'
   }]
 }})
 expect(saved.status(),await saved.text()).toBe(200)
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/')
 const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
 await nav.getByRole('button',{name:'Бизнес-процессы',exact:true}).click()
 await page.getByRole('group',{name:'Представление бизнес-архитектуры'}).getByRole('button',{name:'Матрица зависимостей'}).click()
 const matrix=page.getByRole('region',{name:'Таблица зависимостей БП'})
 await expect(matrix).toBeVisible()
 await expect(matrix.getByRole('button',{name:'Открыть БП '+main.name+' для объекта '+system.name})).toBeVisible()
 await page.getByRole('group',{name:'Тип матрицы БП'}).getByRole('button',{name:'БП × Потоки'}).click()
 await expect(matrix.getByRole('button',{name:'Открыть БП '+main.name+' для объекта '+flow.name})).toBeVisible()
 await matrix.getByRole('button',{name:'Открыть БП '+main.name+' для объекта '+flow.name}).click()
 await page.getByRole('button',{name:'Паспорт и шаги'}).click()
 const dlg=page.getByRole('dialog',{name:'Паспорт бизнес-процесса'})
 await expect(dlg.getByRole('textbox',{name:'Владелец бизнес-процесса'})).toHaveValue('Architecture owner')
 const wait=page.waitForEvent('download')
 await dlg.getByRole('button',{name:'Скачать описание БП (.md)'}).click()
 const download=await wait
 expect(download.suggestedFilename()).toMatch(/^ArchitectureHub_BP_.*\.md$/)
 const path=await download.path()
 expect(path).toBeTruthy()
 const markdown=await readFile(path!,'utf8')
 expect(markdown).toContain('# '+main.name)
 expect(markdown).toContain('Architecture owner')
 expect(markdown).toContain('Transfer identifiers')
 expect(markdown).toContain(flow.name)
 expect(markdown).toContain(attribute.name)
 expect(markdown).toContain('Версия паспорта: 1')
 expect(markdown).toContain('не подтверждает фактическое прохождение трафика')
})

for(const width of [1440,390]){
 test(`business dependency matrix keeps registry roles distinct from steps, and exports the visible scope (${width}px)`,async({page,request})=>{
  await page.setViewportSize({width,height:900})
  const {category,main,system,other,flow}=await setup(request)
  const outsideArea=await created(request,'/business/categories',{name:'QA-MATRIX-Area-'+main.id})
  const parent=await created(request,'/business/processes',{name:'QA-MATRIX-Process-'+main.id,category_id:outsideArea.id})
  const outside=await created(request,'/objects',{name:'QA-MATRIX-Outside-'+main.id,kind:'system'})
  const role='  =Роль "ИС"; чтение'
  const link=await created(request,'/business/system-links',{process_id:main.id,system_id:system.id,role})
  await created(request,'/business/system-links',{process_id:parent.id,system_id:outside.id,role:'Не включать'})
  const saved=await request.put(api+'/business/process-passports/'+main.id,{data:{
   expected_revision:0,owner:'Владелец '+main.name,
   steps:[
    {name:'Один',system_id:system.id,flow_id:flow.id},
    {name:'Два',system_id:system.id,flow_id:flow.id},
    {name:'Три',system_id:other.id}
   ]
  }})
  expect(saved.status(),await saved.text()).toBe(200)
  const writes:string[]=[]
  page.on('request',req=>{if(req.url().includes('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method()))writes.push(req.url())})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.goto('/')
  await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Бизнес-процессы',exact:true}).click()
  await page.getByRole('button',{name:'Матрица зависимостей',exact:true}).click()
  const section=page.getByRole('region',{name:'Матрица бизнес-процессов',exact:true})
  const search=section.getByRole('textbox',{name:'Поиск процесса в матрице'})
  await search.fill('  ВЛАДЕЛЕЦ '+main.name.toUpperCase()+'  ')
  const grid=section.getByRole('region',{name:'Таблица зависимостей БП'})
  const linked=grid.getByRole('button',{name:'Открыть БП '+main.name+' для объекта '+system.name,exact:true})
  await expect(linked).toContainText('=Роль "ИС"; чтение')
  await expect(linked).toContainText('Реестр и шаги БП · 2')
  await expect(grid.getByRole('button',{name:'Открыть БП '+main.name+' для объекта '+other.name,exact:true})).toContainText('В шагах БП')
  await expect(grid.getByRole('columnheader',{name:outside.name,exact:true})).toHaveCount(0)
  await expect(section.getByText('1 БП · 2 объектов · 2 отметок',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  const download=async()=>{
   const event=page.waitForEvent('download')
   await section.getByRole('button',{name:'Скачать CSV'}).click()
   const file=await event
   return {name:file.suggestedFilename(),csv:await readFile((await file.path())!,'utf8')}
  }
  const systems=await download()
  expect(systems.name).toBe('architecture-hub-process-systems.csv')
  expect(systems.csv.charCodeAt(0)).toBe(0xfeff)
  expect(systems.csv.trimEnd().split('\r\n')).toHaveLength(3)
  expect(systems.csv).toContain(`"Реестр и шаги БП";"${link.id}";"'  =Роль ""ИС""; чтение";"2"`)
  expect(systems.csv).toContain(`"${other.id}";"${other.name}";"Шаги БП";"";"";"1"`)
  expect(systems.csv).not.toContain(parent.id)
  expect(systems.csv).not.toContain(outside.id)
  await section.getByRole('button',{name:'БП × Потоки',exact:true}).click()
  const flows=await download()
  expect(flows.name).toBe('architecture-hub-process-flows.csv')
  expect(flows.csv.trimEnd().split('\r\n')).toHaveLength(2)
  expect(flows.csv).toContain(`"${flow.id}";"${flow.name}";"Шаги БП";"";"";"2"`)
  await section.getByRole('button',{name:'БП × ИС',exact:true}).click()
  const areas=page.getByRole('group',{name:'Выбор бизнес-областей'})
  await areas.getByRole('button',{name:category.name,exact:true}).click()
  await search.clear()
  await expect(grid.getByRole('columnheader',{name:outside.name,exact:true})).toHaveCount(0)
  expect((await download()).csv).not.toContain(parent.id)
  await search.fill('NO_MATCH_'+main.id)
  await expect(section.getByRole('button',{name:'Скачать CSV'})).toBeDisabled()
  expect(writes).toEqual([])
 })
}
