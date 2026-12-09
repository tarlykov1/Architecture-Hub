import {expect,test,type APIRequestContext,type Page} from '@playwright/test'
import {openWorkspace} from './workspaceNavigation'

const api='http://127.0.0.1:8001/api'
async function create(request:APIRequestContext,path:string,data:object){
 const response=await request.post(api+path,{data})
 expect(response.status(),await response.text()).toBe(201)
 return await response.json() as {id:string;name:string;code:string}
}
async function seed(request:APIRequestContext){
 const key='qa-attribute-'+crypto.randomUUID().slice(0,8)
 const system=await create(request,'/objects',{kind:'system',name:'ИС '+key})
 const from=await create(request,'/infra',{kind:'vm',system_id:system.id,name:'Источник '+key})
 const to=await create(request,'/infra',{kind:'vm',system_id:system.id,name:'Приёмник '+key})
 const flow=await create(request,'/flows',{name:'Поток '+key,source_id:from.id,target_id:to.id})
 const attribute=await create(request,'/data-attributes',{
  code:key+'.field',name:'Атрибут '+key,description:'Описание '+key,data_type:'string',sensitivity:'unclassified',
 })
 return {key,flow,attribute}
}
async function openCatalog(page:Page,name:string){
 await openWorkspace(page,'Потоки')
 await page.getByRole('region',{name:'Реестр технических потоков'}).getByRole('button',{name,exact:true}).click()
 await page.getByRole('group',{name:'Действия с данными и маршрутом'}).getByRole('button',{name:'Атрибуты',exact:true}).click()
 const drawer=page.getByRole('dialog',{name:'Атрибуты потоков данных'})
 await expect(drawer.getByRole('tab',{name:/^Справочник/})).toHaveAttribute('aria-selected','true')
 return drawer
}

for(const width of [1440,390]){
 test.describe(`attribute definition draft at ${width}px`,()=>{
  test.beforeEach(async({page})=>{
   await page.setViewportSize({width,height:900})
   await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  })

  test('every field is checked against the current definition, including cleared code',async({page,request})=>{
   const f=await seed(request)
   const prompts:string[]=[]
   page.on('dialog',dialog=>{prompts.push(dialog.message());void dialog.dismiss()})
   await page.goto('/')
   const drawer=await openCatalog(page,f.flow.name)
   await drawer.getByLabel('Поиск атрибутов').fill(f.attribute.code)
   await drawer.getByRole('button',{name:'Редактировать',exact:true}).click()
   const close=drawer.getByRole('button',{name:'Закрыть справочник'})
   const changes=[
    ['Уникальный код','',f.attribute.code],
    ['Название','Новое название',f.attribute.name],
    ['Описание','','Описание '+f.key],
    ['Тип данных','integer','string'],
    ['Классификация','internal','unclassified'],
   ]
   for(const [i,[label,changed,original]] of changes.entries()){
    const field=drawer.getByRole(label==='Классификация'?'combobox':'textbox',{name:label,exact:true})
    const update=(value:string)=>label==='Классификация'?field.selectOption(value):field.fill(value)
    await update(changed)
    await close.click()
    expect(prompts).toHaveLength(i+1)
    await expect(field).toHaveValue(changed)
    await update(original)
   }
   await close.click()
   await expect(drawer).toHaveCount(0)
   expect(prompts).toHaveLength(changes.length)
  })

  test('name-only draft survives Escape, Back and attempts to discard or switch forms',async({page,request})=>{
   const f=await seed(request)
   const prompts:string[]=[]
   let allowDiscard=false
   page.on('dialog',dialog=>{prompts.push(dialog.message());void (allowDiscard?dialog.accept():dialog.dismiss())})
   await page.goto('/')
   const drawer=await openCatalog(page,f.flow.name)
   await drawer.getByLabel('Поиск атрибутов').fill(f.attribute.code)
   await drawer.getByRole('button',{name:'+ Атрибут',exact:true}).click()
   const name=drawer.getByLabel('Название',{exact:true})
   await name.fill('Сохранить ввод')
   await page.keyboard.press('Escape')
   await expect(name).toHaveValue('Сохранить ввод')
   await drawer.getByRole('button',{name:'Отмена',exact:true}).click()
   await drawer.getByRole('button',{name:'Редактировать',exact:true}).click()
   await expect(name).toHaveValue('Сохранить ввод')
   const url=page.url()
   await page.goBack()
   await expect.poll(()=>prompts.length).toBe(4)
   await expect(page).toHaveURL(url)
   await expect(name).toHaveValue('Сохранить ввод')
   expect(prompts[3]).toContain('Перейти без сохранения')
   allowDiscard=true
   await page.goBack()
   await expect(drawer).toHaveCount(0)
   await expect.poll(()=>page.url()).not.toBe(url)
   expect(prompts).toHaveLength(5)
  })

  test('failed save keeps input and successful save resets the guard',async({page,request})=>{
   const f=await seed(request)
   const prompts:string[]=[]
   page.on('dialog',dialog=>{prompts.push(dialog.message());void dialog.dismiss()})
   let rejectNext=true
   await page.route('**/api/data-attributes',route=>{
    if(route.request().method()==='POST'&&rejectNext){
     rejectNext=false
     return route.fulfill({status:503,json:{detail:'Искусственная ошибка записи'}})
    }
    return route.continue()
   })
   await page.goto('/')
   const drawer=await openCatalog(page,f.flow.name)
   await drawer.getByRole('button',{name:'+ Атрибут',exact:true}).click()
   const code=drawer.getByLabel('Уникальный код')
   await code.fill(f.key+'.saved')
   await drawer.getByLabel('Название',{exact:true}).fill('Новый '+f.key)
   const save=drawer.getByRole('button',{name:'Сохранить атрибут'})
   await save.click()
   await expect(drawer.getByRole('alert')).toContainText('Не удалось сохранить атрибут')
   await expect(code).toHaveValue(f.key+'.saved')
   await drawer.getByRole('button',{name:'Закрыть справочник'}).click()
   expect(prompts).toHaveLength(1)
   await expect(code).toHaveValue(f.key+'.saved')
   await save.click()
   await expect(drawer.getByText('Атрибут сохранён',{exact:true})).toBeVisible()
   await expect(code).toHaveCount(0)
   await drawer.getByRole('button',{name:'Закрыть справочник'}).click()
   await expect(drawer).toHaveCount(0)
   expect(prompts).toHaveLength(1)
   const response=await request.get(api+'/data-attributes')
   expect(response.ok()).toBeTruthy()
   const rows=await response.json() as Array<{code:string;name:string}>
   expect(rows.filter(row=>row.code===f.key+'.saved')).toMatchObject([{name:'Новый '+f.key}])
  })

  if(width===1440)test('clicking on the actual backdrop preserves the draft unless confirmed',async({page,request})=>{
   const f=await seed(request)
   const prompts:string[]=[]
   page.on('dialog',dialog=>{prompts.push(dialog.message());void (prompts.length===1?dialog.dismiss():dialog.accept())})
   await page.goto('/')
   const drawer=await openCatalog(page,f.flow.name)
   await drawer.getByRole('button',{name:'+ Атрибут',exact:true}).click()
   const name=drawer.getByLabel('Название',{exact:true})
   await name.fill('Черновик')
   await page.mouse.click(10,50)
   await expect(name).toHaveValue('Черновик')
   expect(prompts).toHaveLength(1)
   await page.mouse.click(10,50)
   await expect(drawer).toHaveCount(0)
   expect(prompts).toHaveLength(2)
  })
 })
}
