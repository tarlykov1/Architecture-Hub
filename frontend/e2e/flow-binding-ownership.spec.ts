import {expect,test,type APIRequestContext,type Page} from '@playwright/test'
import {openWorkspace} from './workspaceNavigation'

const api='http://127.0.0.1:8001/api'
async function create(request:APIRequestContext,path:string,data:object){
 const response=await request.post(api+path,{data})
 expect(response.status(),await response.text()).toBe(201)
 return await response.json() as {id:string;name:string}
}
async function fixture(request:APIRequestContext){
 const key='qa-binding-'+crypto.randomUUID().slice(0,8)
 const system=await create(request,'/objects',{kind:'system',name:'ИС '+key})
 const category=await create(request,'/business/categories',{name:'Категория '+key})
 const process=await create(request,'/business/processes',{name:'Процесс '+key,category_id:category.id})
 const from=await create(request,'/infra',{kind:'vm',system_id:system.id,name:'Источник '+key})
 const to=await create(request,'/infra',{kind:'vm',system_id:system.id,name:'Приёмник '+key})
 const a=await create(request,'/flows',{name:'Поток А '+key,source_id:from.id,target_id:to.id})
 const b=await create(request,'/flows',{name:'Поток Б '+key,source_id:to.id,target_id:from.id})
 const one=await create(request,'/data-attributes',{name:'Атрибут А '+key,code:key+'.a'})
 const two=await create(request,'/data-attributes',{name:'Атрибут Б '+key,code:key+'.b'})
 const linkA=await create(request,'/flow-data-uses',{flow_id:a.id,attribute_id:one.id})
 const linkB=await create(request,'/flow-data-uses',{flow_id:b.id,attribute_id:two.id})
 return {a,b,one,two,linkA,linkB,system,process}
}
async function openCatalog(page:Page,name:string){
 await openWorkspace(page,'Потоки')
 await page.getByRole('region',{name:'Реестр технических потоков'})
  .getByRole('button',{name,exact:true}).click()
 await page.getByRole('group',{name:'Действия с данными и маршрутом'}).getByRole('button',{name:'Атрибуты',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
 await dialog.getByRole('tab',{name:'Данные потока',exact:true}).click()
 return dialog
}
async function readRows(request:APIRequestContext,id:string){
 const response=await request.get(api+'/flows/'+id+'/data-map')
 expect(response.ok()).toBeTruthy()
 return (await response.json()).attributes as Array<{id:string;attribute_id:string;consumer_system_id:string|null;process_id:string|null;purpose:string;verification:string}>
}
function deferred(){
 let release!:()=>void
 const promise=new Promise<void>(resolve=>{release=resolve})
 return {promise,release}
}
for(const width of [1440,390]){
 test.describe(`flow binding ownership at ${width}px`,()=>{
  test.beforeEach(async({page})=>{
   await page.setViewportSize({width,height:900})
   await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  })

  test('out-of-order, failed and wrong-owner responses cannot expose another flow’s actions',async({page,request})=>{
   const f=await fixture(request)
   const bStarted=deferred(),bReply=deferred()
   let bRequest=0
   await page.route('**/api/flows/'+f.b.id+'/data-map',async route=>{
    bRequest++
    if(bRequest===1){
     bStarted.release()
     await bReply.promise
     await route.continue().catch(()=>{})
    }else if(bRequest===2){
     await route.fulfill({status:503,json:{detail:'Synthetic unavailable map'}})
    }else if(bRequest===3){
     await route.fulfill({json:{flow_id:f.a.id,attributes:await readRows(request,f.a.id)}})
    }else await route.continue()
   })
   const deletes:string[]=[]
   page.on('request',r=>{if(r.method()==='DELETE')deletes.push(new URL(r.url()).pathname)})
   page.on('dialog',d=>void d.accept())
   await page.goto('/')
   const dialog=await openCatalog(page,f.a.name)
   const chooser=dialog.getByRole('combobox',{name:'Выбрать поток для атрибутов'})
   const remove=dialog.getByRole('button',{name:'Убрать из потока'})
   await expect(dialog.getByText(f.one.name,{exact:true})).toBeVisible()
   await chooser.selectOption(f.b.id)
   await bStarted.promise
   await expect(dialog.getByText('Загрузка данных выбранного потока…')).toBeVisible()
   await expect(dialog.getByText(f.one.name,{exact:true})).toHaveCount(0)
   await expect(remove).toHaveCount(0)
   await expect(dialog.getByRole('button',{name:'Привязать',exact:true})).toHaveCount(0)
   await chooser.selectOption(f.a.id)
   await expect(dialog.getByText(f.one.name,{exact:true})).toBeVisible()
   bReply.release()
   await chooser.selectOption(f.b.id)
   const alert=dialog.getByRole('alert')
   await expect(alert).toContainText('Не удалось загрузить данные выбранного потока')
   await expect(remove).toHaveCount(0)
   await expect(dialog.getByText(/Атрибутов для выбранного контекста нет/)).toHaveCount(0)
   await alert.getByRole('button',{name:'Повторить',exact:true}).click()
   await expect.poll(()=>bRequest).toBe(3)
   await expect(alert).toContainText('Не удалось загрузить данные выбранного потока')
   await expect(remove).toHaveCount(0)
   expect(deletes).toEqual([])
   await alert.getByRole('button',{name:'Повторить',exact:true}).click()
   await expect(dialog.getByText(f.two.name,{exact:true})).toBeVisible()
   await remove.click()
   await expect(dialog.getByText(/Атрибутов для выбранного контекста нет/)).toBeVisible()
   expect(deletes).toEqual(['/api/flow-data-uses/'+f.linkB.id])
   await page.reload()
   const reopened=await openCatalog(page,f.a.name)
   await expect(reopened.getByText(f.one.name,{exact:true})).toBeVisible()
   expect((await readRows(request,f.a.id)).map(row=>row.id)).toEqual([f.linkA.id])
   expect(await readRows(request,f.b.id)).toEqual([])
  })

  test('draft belongs to its original flow through selector and matrix, then is cleared on save',async({page,request})=>{
   const f=await fixture(request)
   await page.goto('/')
   const dialog=await openCatalog(page,f.a.name)
   const chooser=dialog.getByRole('combobox',{name:'Выбрать поток для атрибутов'})
   const attribute=dialog.getByRole('combobox',{name:'Атрибут для привязки'})
   const consumer=dialog.getByRole('combobox',{name:'Потребитель атрибута'})
   const process=dialog.getByRole('combobox',{name:'Процесс атрибута'})
   const purpose=dialog.getByRole('textbox',{name:'Для чего используется'})
   const status=dialog.getByRole('combobox',{name:'Достоверность'})
   await attribute.selectOption(f.two.id)
   await consumer.selectOption(f.system.id)
   await process.selectOption(f.process.id)
   await purpose.fill('Привязка только для исходного потока')
   await status.selectOption('verified')
   async function checkEmpty(){
    await expect(attribute).toHaveValue('')
    await expect(consumer).toHaveValue('')
    await expect(process).toHaveValue('')
    await expect(purpose).toHaveValue('')
    await expect(status).toHaveValue('draft')
    await expect(dialog.getByRole('button',{name:'Привязать',exact:true})).toBeDisabled()
   }
   await chooser.selectOption(f.b.id)
   await checkEmpty()
   await chooser.selectOption(f.a.id)
   await expect(purpose).toHaveValue('Привязка только для исходного потока')
   await dialog.getByRole('tab',{name:'Матрица',exact:true}).click()
   await dialog.getByRole('region',{name:'Матрица потоков и атрибутов'})
    .getByRole('button',{name:f.b.name,exact:true}).click()
   await expect(chooser).toHaveValue(f.b.id)
   await checkEmpty()
   await chooser.selectOption(f.a.id)
   await expect(attribute).toHaveValue(f.two.id)
   await expect(consumer).toHaveValue(f.system.id)
   await expect(process).toHaveValue(f.process.id)
   await expect(status).toHaveValue('verified')
   await dialog.getByRole('button',{name:'Привязать',exact:true}).click()
   await expect(dialog.getByText('Атрибут привязан к потоку')).toBeVisible()
   await checkEmpty()
   expect(await readRows(request,f.a.id)).toContainEqual(expect.objectContaining({
    attribute_id:f.two.id,consumer_system_id:f.system.id,process_id:f.process.id,
    purpose:'Привязка только для исходного потока',verification:'verified',
   }))
   expect((await readRows(request,f.b.id)).map(row=>row.id)).toEqual([f.linkB.id])
  })
 })
}

test('public demo renders an empty owned data map without requesting a live flow',async({page})=>{
 await page.route('**/api/auth/mode',route=>route.fulfill({json:{open_access:false}}))
 const remoteMaps:string[]=[]
 page.on('request',request=>{if(request.url().endsWith('/data-map'))remoteMaps.push(request.url())})
 await page.goto('/')
 const dialog=await openCatalog(page,'Демо: запросы портала')
 await expect(dialog.getByText(/Атрибутов для выбранного контекста нет/)).toBeVisible()
 await expect(dialog.getByRole('alert')).toHaveCount(0)
 expect(remoteMaps).toEqual([])
})
