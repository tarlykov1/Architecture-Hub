import {readFile} from 'node:fs/promises'
import {expect,test,type APIRequestContext,type Page} from '@playwright/test'
import {openWorkspace} from './workspaceNavigation'

const api='http://127.0.0.1:8001/api'
async function create(request:APIRequestContext,path:string,data:object){
 const response=await request.post(api+path,{data})
 expect(response.status(),await response.text()).toBe(201)
 return await response.json() as {id:string;name:string;code?:string}
}
async function openMatrix(page:Page,flowName:string){
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/')
 await openWorkspace(page,'Потоки')
 const registry=page.getByRole('region',{name:'Реестр технических потоков'})
 await registry.getByRole('button',{name:flowName,exact:true}).click()
 await page.getByRole('group',{name:'Действия с данными и маршрутом'}).getByRole('button',{name:'Атрибуты',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
 await dialog.getByRole('tab',{name:'Матрица',exact:true}).click()
 return dialog
}
for(const width of [1440,320,360,390]){
 test(`flow attribute matrix groups canonical contexts, exports filters and stays read-only at ${width}px`,async({page,request})=>{
  await page.setViewportSize({width,height:900})
  const key='qa-matrix-'+crypto.randomUUID().slice(0,8)
  const is=await create(request,'/objects',{kind:'system',name:'Источник '+key})
  const consumer=await create(request,'/objects',{kind:'system',name:'Потребитель '+key})
  const vm=await create(request,'/infra',{kind:'vm',system_id:is.id,name:'Сервер '+key})
  const peer=await create(request,'/infra',{kind:'vm',system_id:consumer.id,name:'Приёмник '+key})
  const first=await create(request,'/flows',{name:'Основной '+key,source_id:vm.id,target_id:peer.id})
  const other=await create(request,'/flows',{name:'Другой '+key,source_id:peer.id,target_id:vm.id})
  const attr=await create(request,'/data-attributes',{name:'Код сотрудника '+key,code:key+'.employee',sensitivity:'internal'})
  const extra=await create(request,'/data-attributes',{name:'Отдельный атрибут '+key,code:key+'.extra'})
  const registryOnly=await create(request,'/data-attributes',{name:'Только справочник '+key,code:key+'.registry'})
  const a=await create(request,'/flow-data-uses',{flow_id:first.id,attribute_id:attr.id,consumer_system_id:consumer.id,verification:'verified'})
  const b=await create(request,'/flow-data-uses',{flow_id:first.id,attribute_id:attr.id,consumer_system_id:is.id,verification:'assumed'})
  await create(request,'/flow-data-uses',{flow_id:other.id,attribute_id:extra.id,verification:'draft'})
  const writes:string[]=[]
  page.on('request',r=>{if(r.url().includes('/api/')&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.url())})
  const dialog=await openMatrix(page,first.name)
  const matrix=dialog.getByRole('region',{name:'Матрица потоков и атрибутов'})
  const flowSearch=matrix.getByRole('searchbox',{name:'Поиск по потоку в матрице'})
  const attributeSearch=matrix.getByRole('searchbox',{name:'Поиск по атрибуту в матрице'})
  await expect(matrix.getByText('Поиск по потоку',{exact:true})).toBeVisible()
  await expect(matrix.getByText('Поиск по атрибуту',{exact:true})).toBeVisible()
  const reset=matrix.getByRole('button',{name:'Сбросить фильтры'})
  await expect(reset).toBeDisabled()
  const flowBox=await flowSearch.boundingBox(),attributeBox=await attributeSearch.boundingBox()
  expect(flowBox).not.toBeNull()
  expect(attributeBox).not.toBeNull()
  if(width<640){
   for(const box of [flowBox!,attributeBox!]){
    expect(box.width).toBeGreaterThanOrEqual(width-52)
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.x+box.width).toBeLessThanOrEqual(width)
   }
   expect(attributeBox!.y).toBeGreaterThanOrEqual(flowBox!.y+flowBox!.height)
  }else{
   expect(flowBox!.width).toBeGreaterThanOrEqual(160)
   expect(attributeBox!.width).toBeGreaterThanOrEqual(160)
   expect(Math.abs(flowBox!.y-attributeBox!.y)).toBeLessThan(2)
  }
  await flowSearch.fill('  '+key.toUpperCase()+'  ')
  await expect(matrix.getByText('Потоки: 2 · Атрибуты: 2 · Привязки: 3')).toBeVisible()
  await expect(matrix.getByRole('columnheader',{name:new RegExp(registryOnly.name)})).toHaveCount(0)
  await attributeSearch.fill(attr.code!)
  await expect(matrix.getByText('Потоки: 1 · Атрибуты: 1 · Привязки: 2')).toBeVisible()
  await expect(matrix.getByRole('cell').filter({hasText:'Подтверждено'})).toContainText('Предполагается')
  expect(await dialog.evaluate(el=>el.scrollWidth)).toBeLessThanOrEqual(width+2)
  const ready=page.waitForEvent('download')
  await matrix.getByRole('button',{name:'Скачать CSV'}).click()
  const download=await ready
  expect(download.suggestedFilename()).toBe('architecture-hub-flow-attributes.csv')
  const csv=await readFile((await download.path())!,'utf8')
  expect(csv.trimEnd().split('\r\n')).toHaveLength(3)
  expect(csv).toContain(`"${a.id}";"${consumer.name}";"Не указан";"Подтверждено";"Реестр привязок атрибутов"`)
  expect(csv).toContain(`"${b.id}";"${is.name}";"Не указан";"Предполагается";"Реестр привязок атрибутов"`)
  expect(csv).not.toContain(other.id)
  expect(csv).not.toContain(extra.id)
  if(process.env.AH_MATRIX_CAPTURE_DIR){
   await matrix.locator('.flowMatrixToolbar').screenshot({path:process.env.AH_MATRIX_CAPTURE_DIR+'/matrix-toolbar-'+width+'.png'})
  }
  await reset.click()
  await expect(flowSearch).toHaveValue('')
  await expect(attributeSearch).toHaveValue('')
  await expect(reset).toBeDisabled()
  await flowSearch.fill(key)
  await expect(matrix.getByRole('status').filter({hasText:'Потоки: 2 · Атрибуты: 2 · Привязки: 3'})).toBeVisible()
  await flowSearch.fill('Нет совпадений '+key)
  await expect(matrix.getByRole('status').filter({hasText:'Потоки: 0 · Атрибуты: 0 · Привязки: 0'})).toBeVisible()
  await expect(matrix.getByRole('button',{name:'Скачать CSV'})).toBeDisabled()
  await reset.click()
  await matrix.getByRole('button',{name:first.name,exact:true}).click()
  await expect(dialog.getByRole('tab',{name:'Данные потока'})).toHaveAttribute('aria-selected','true')
  await expect(dialog.getByRole('combobox',{name:'Выбрать поток для атрибутов'})).toHaveValue(first.id)
  expect(writes).toEqual([])
 })
}

test('matrix never offers an empty export when its data could not be loaded',async({page,request})=>{
 const key='matrix-retry-'+crypto.randomUUID().slice(0,8)
 const system=await create(request,'/objects',{kind:'system',name:key})
 const from=await create(request,'/infra',{kind:'vm',system_id:system.id,name:key+'-a'})
 const to=await create(request,'/infra',{kind:'vm',system_id:system.id,name:key+'-b'})
 const flow=await create(request,'/flows',{name:key,source_id:from.id,target_id:to.id})
 let fail=true
 await page.route('**/api/flow-data-uses',route=>fail?route.fulfill({status:503,json:{detail:'Fixture temporarily unavailable'}}):route.continue())
 const dialog=await openMatrix(page,flow.name)
 const alert=dialog.getByRole('alert')
 await expect(alert).toContainText('Не удалось загрузить определения и привязки')
 await expect(dialog.getByRole('button',{name:'Скачать CSV'})).toHaveCount(0)
 fail=false
 await alert.getByRole('button',{name:'Повторить загрузку'}).click()
 await expect(dialog.getByRole('region',{name:'Матрица потоков и атрибутов'})).toBeVisible()
})

for(const width of [1440,390]){
 test(`flow registry opens the matrix directly without selecting a flow at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const writes:string[]=[]
  page.on('request',r=>{if(r.url().includes('/api/')&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.url())})
  await page.goto('/')
  await openWorkspace(page,'Потоки')
  const registry=page.getByRole('region',{name:'Реестр технических потоков'})
  await expect(registry).toBeVisible()
  await expect(registry.getByRole('button',{pressed:true})).toHaveCount(0)
  const matrixButton=page.getByRole('button',{name:'Матрица потоков и атрибутов',exact:true})
  await expect(matrixButton).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  await matrixButton.click()
  const plane=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
  await expect(plane.getByRole('tab',{name:'Матрица',exact:true})).toHaveAttribute('aria-selected','true')
  await expect(plane.getByRole('region',{name:'Матрица потоков и атрибутов'})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  await page.keyboard.press('Escape')
  await expect(plane).toHaveCount(0)
  await expect(registry.getByRole('button',{pressed:true})).toHaveCount(0)
  expect(writes).toEqual([])
 })
}
