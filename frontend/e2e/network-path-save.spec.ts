import {expect,test,type Page,type APIRequestContext} from '@playwright/test'

async function fixture(page:Page,request:APIRequestContext){
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001/api'
  const marker='QA-WORK-Route-'+crypto.randomUUID()
  async function create(endpoint:string,data:Record<string,unknown>){
    const r=await request.post(api+endpoint,{data})
    expect(r.status(),await r.text()).toBe(201)
    return (await r.json()).id as string
  }
  const system=await create('/objects',{name:marker,kind:'system'})
  const source=await create('/infra',{name:marker+'-Source',kind:'vm',system_id:system})
  const target=await create('/infra',{name:marker+'-Target',kind:'vm',system_id:system})
  const flow=await create('/flows',{name:marker,source_id:source,target_id:target,protocol:'HTTPS',port:'443'})
  const asset=await create('/network-assets',{name:marker+'-Firewall',kind:'firewall',verification:'verified'})
  const path='/api/flows/'+flow+'/network-path'
  const seeded=await request.put('http://127.0.0.1:8001'+path,{data:[{asset_id:asset,position:0,notes:'До записи',verification:'verified'}]})
  expect(seeded.ok(),await seeded.text()).toBe(true)
  const readPath=async()=>(await request.get('http://127.0.0.1:8001'+path)).json()
  const dialog=page.getByRole('dialog',{name:'Технический маршрут потока'})
  async function open(){
    await page.getByRole('region',{name:'Реестр технических потоков'}).getByRole('button',{name:marker,exact:true}).click()
    await page.getByRole('complementary',{name:'Карточка: '+marker}).getByRole('button',{name:'Маршрут',exact:true}).click()
    await expect(dialog).toBeVisible()
  }
  await page.goto('/flows?system='+system)
  await open()
  return {dialog,path,readPath,open,marker}
}

test('AH-ACC-008: a failed usage refresh does not turn a stored route into a failed save',async({page,request})=>{
  const {dialog,path,readPath,open}=await fixture(page,request)
  const note=dialog.getByLabel('Примечание шага 1')
  await expect(note).toHaveValue('До записи')
  let saved=false,refreshFailures=0
  await page.route('**'+path,async route=>{
    if(route.request().method()!=='PUT')return route.continue()
    const response=await route.fetch()
    saved=response.ok()
    await route.fulfill({response})
  })
  await page.route('**/api/network-paths/usage',route=>{
    if(!saved)return route.continue()
    refreshFailures++
    return route.fulfill({status:503,json:{detail:'Справочник временно недоступен'}})
  })
  await note.fill('Проверено после PUT')
  await dialog.getByRole('button',{name:'Сохранить маршрут'}).click()
  await expect.poll(()=>refreshFailures).toBe(1)
  expect((await readPath()).hops[0].notes).toBe('Проверено после PUT')
  await expect(dialog.getByText('Маршрут сохранён как заявленная техническая модель',{exact:true})).toBeVisible()
  await expect(dialog.getByText(/Не удалось сохранить маршрут/)).toHaveCount(0)
  await expect(dialog.getByText('Список использований не обновился.',{exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Закрыть маршрут'}).click()
  await open()
  await expect(note).toHaveValue('Проверено после PUT')
})

test('AH-ACC-008: a delayed write locks editing and a rejected write leaves the draft',async({page,request})=>{
  const {dialog,path,readPath}=await fixture(page,request)
  const note=dialog.getByLabel('Примечание шага 1')
  await expect(note).toHaveValue('До записи')
  let release=()=>{},seen=false
  const held=new Promise<void>(resolve=>{release=resolve})
  await page.route('**'+path,async route=>{
    if(route.request().method()!=='PUT')return route.continue()
    seen=true
    await held
    await route.fulfill({status:503,json:{detail:'Запись временно недоступна'}})
  })
  await note.fill('Черновик не потерян')
  await dialog.getByRole('button',{name:'Сохранить маршрут'}).click()
  try{
    await expect.poll(()=>seen).toBe(true)
    await expect(note).toBeDisabled({timeout:1800})
    await expect(dialog.getByLabel('Поток для сетевого маршрута')).toBeDisabled()
    await expect(dialog.getByRole('button',{name:'Удалить из маршрута'})).toBeDisabled()
  }finally{release()}
  await expect(dialog.getByRole('alert')).toContainText('Не удалось сохранить маршрут')
  await expect(dialog.getByText(/Маршрут сохранён/)).toHaveCount(0)
  await expect(note).toBeEnabled()
  await expect(note).toHaveValue('Черновик не потерян')
  await expect(dialog.getByRole('button',{name:'Сохранить маршрут'})).toBeEnabled()
  expect((await readPath()).hops[0].notes).toBe('До записи')
})

test('AH-ACC-008: confirmed hops do not establish a confirmed route in either entry point',async({page,request})=>{
  const {dialog,marker,readPath}=await fixture(page,request)
  const data=await readPath()
  expect(data.declared_only).toBe(true)
  expect(data.hops[0].verification).toBe('verified')
  await expect(dialog.getByText('Маршрут не подтверждён',{exact:true})).toBeVisible()
  await expect(dialog.getByLabel('Достоверность шага 1')).toHaveValue('verified')
  await page.goto('/systems')
  await page.getByRole('button',{name:'Оборудование',exact:true}).click()
  const inventory=page.getByRole('region',{name:'Оборудование'})
  await inventory.getByRole('row').filter({hasText:marker+'-Firewall'}).getByRole('button',{name:marker,exact:true}).click()
  await expect(inventory.getByText('Маршрут не подтверждён',{exact:true})).toBeVisible()
  await expect(inventory.getByLabel('Достоверность шага 1')).toHaveValue('verified')
})

test('AH-ACC-008: a failed route load is not mistaken for an empty route',async({page,request})=>{
  const {dialog,path,open}=await fixture(page,request)
  await expect(dialog.getByLabel('Примечание шага 1')).toHaveValue('До записи')
  await dialog.getByRole('button',{name:'Закрыть маршрут'}).click()
  await page.route('**'+path,route=>route.fulfill({status:503,json:{detail:'Маршрут временно недоступен'}}))
  await open()
  await expect(dialog.getByRole('alert')).toContainText('Не удалось загрузить маршрут')
  await expect(dialog.getByText(/Промежуточные объекты не описаны/)).toHaveCount(0)
  await expect(dialog.getByLabel('Добавить объект в маршрут')).toHaveCount(0)
})
