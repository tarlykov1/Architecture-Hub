import {expect,test} from '@playwright/test'

const api='http://127.0.0.1:8001/api'

for(const width of [1440,390])test(`AH-ACC-006: one flow, 60 distinct attributes and independent 15/9 BP contexts at ${width}px`,async({page,request})=>{
 test.setTimeout(90000)
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const tag='QA-ACC006-'+crypto.randomUUID().slice(0,8)
 const create=async(path:string,data:object)=>{
  const response=await request.post(api+path,{data})
  expect(response.status(),await response.text()).toBe(201)
  return await response.json() as {id:string;name:string;code?:string}
 }
 const system=await create('/objects',{kind:'system',name:tag+' IS'})
 const source=await create('/infra',{kind:'vm',system_id:system.id,name:tag+' source'})
 const target=await create('/infra',{kind:'vm',system_id:system.id,name:tag+' target'})
 const flow=await create('/flows',{name:tag+' exchange',source_id:source.id,target_id:target.id})
 const category=await create('/business/categories',{name:tag+' category'})
 const a=await create('/business/processes',{name:tag+' BP A',category_id:category.id})
 const b=await create('/business/processes',{name:tag+' BP B',category_id:category.id})
 const attrs:string[]=[]
 const codes:string[]=[]
 for(let i=0;i<60;i++){
  const attribute=await create('/data-attributes',{name:tag+' field '+i,code:tag+'.'+i,data_type:'string'})
  attrs.push(attribute.id);codes.push(attribute.code!)
  await create('/flow-data-uses',{flow_id:flow.id,attribute_id:attribute.id,verification:'verified'})
  if(i<15)await create('/flow-data-uses',{flow_id:flow.id,attribute_id:attribute.id,process_id:a.id,verification:'verified'})
  if(i>=10&&i<19)await create('/flow-data-uses',{flow_id:flow.id,attribute_id:attribute.id,process_id:b.id,verification:'verified'})
 }
 const get=async(path:string)=>{
  const response=await request.get(api+path)
  expect(response.status()).toBe(200)
  return response.json()
 }
 const original=await get('/flows/'+flow.id+'/data-map')
 expect(original.flow_id).toBe(flow.id)
 expect(original.attributes).toHaveLength(84)
 expect(new Set(original.attributes.map((v:{attribute_id:string})=>v.attribute_id))).toEqual(new Set(attrs))
 const writes:string[]=[]
 page.on('request',r=>{if(r.url().includes('/api/')&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.url())})
 // The global registry and the diagram use the same flow ID, not cloned rows.
 await page.goto('/flows?system='+system.id)
 const registry=page.getByRole('region',{name:'Реестр технических потоков'})
 await registry.getByRole('button',{name:flow.name,exact:true}).click()
 await page.getByRole('group',{name:'Действия с данными и маршрутом'}).getByRole('button',{name:'Атрибуты',exact:true}).click()
 const drawer=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
 await drawer.getByRole('tab',{name:'Данные потока'}).click()
 await expect(drawer.getByRole('combobox',{name:'Выбрать поток для атрибутов'})).toHaveValue(flow.id)
 const items=drawer.locator('.flowDataRows .flowDataRow')
 const count=drawer.getByLabel('Уникальные атрибуты выбранного контекста')
 const filter=drawer.getByRole('combobox',{name:'Фильтр бизнес-процесса'})
 await expect(items).toHaveCount(84)
 await expect(count).toHaveText('60 из 60 уникальных атрибутов')
 for(const [process,expected] of [[a,codes.slice(0,15)],[b,codes.slice(10,19)]] as const){
  await filter.selectOption(process.id)
  await expect(items).toHaveCount(expected.length)
  await expect(count).toHaveText(expected.length+' из 60 уникальных атрибутов')
  expect((await items.locator('code').allTextContents()).sort()).toEqual([...expected].sort())
  await expect(drawer.getByRole('combobox',{name:'Выбрать поток для атрибутов'})).toHaveValue(flow.id)
 }
 await filter.selectOption('')
 await expect(count).toHaveText('60 из 60 уникальных атрибутов')
 await drawer.getByRole('button',{name:'Закрыть справочник'}).click()
 await registry.getByRole('button',{name:'Закрыть карточку'}).click()
 await page.getByRole('button',{name:'Редактор потоков',exact:true}).click()
 const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
 await expect(board.locator('.react-flow__edge')).toHaveCount(1)
 const edgeId=await board.locator('.react-flow__edge').getAttribute('data-id')
 expect(edgeId).not.toBeNull()
 await board.getByRole('button',{name:'→ Поток'}).click()
 const picker=board.getByRole('combobox',{name:'Выбрать поток на схеме'})
 await picker.selectOption(flow.id)
 const meta=board.getByRole('region',{name:'Атрибуты данных потока'})
 const boardCount=meta.getByLabel('Уникальные атрибуты выбранного контекста')
 const bp=meta.getByRole('combobox',{name:'Фильтр бизнес-процесса'})
 await expect(boardCount).toHaveText('60 из 60 уникальных атрибутов')
 for(const [process,expected] of [[a,codes.slice(0,15)],[b,codes.slice(10,19)]] as const){
  await bp.selectOption(process.id)
  await expect(boardCount).toHaveText(expected.length+' из 60 уникальных атрибутов')
  const rows=meta.locator('.boardFlowDataMapList article')
  await expect(rows).toHaveCount(expected.length)
  expect((await rows.locator('code').allTextContents()).sort()).toEqual([...expected].sort())
  await expect(board.locator('.react-flow__edge')).toHaveCount(1)
  await expect(board.locator('.react-flow__edge')).toHaveAttribute('data-id',edgeId!)
  await expect(picker).toHaveValue(flow.id)
 }
 await bp.selectOption('all')
 await expect(boardCount).toHaveText('60 из 60 уникальных атрибутов')
 const after=await get('/flows/'+flow.id+'/data-map')
 expect(after).toEqual(original)
 const canonical=await get('/flows')
 expect(canonical.filter((f:{source_id:string;target_id:string})=>f.source_id===source.id&&f.target_id===target.id)).toEqual([expect.objectContaining({id:flow.id})])
 expect(writes).toEqual([])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
