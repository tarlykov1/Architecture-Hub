import {expect,test,type Locator,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {publicDemoResponse} from '../src/publicDemo'

const syntheticFlow=(publicDemoResponse('/api/flows') as {id:string;name:string}[])[0]
const attr={id:'qa-data-field',code:'qa.department',name:'Код подразделения (пример)',description:'Синтетический атрибут',data_type:'string',sensitivity:'internal'}
const use={id:'qa-use',flow_id:syntheticFlow.id,attribute_id:attr.id,process_id:null,consumer_system_id:null,purpose:'Тест',verification:'draft'}
function recordRequests(page:Page){
 const calls:string[]=[]
 page.on('request',req=>{const path=new URL(req.url()).pathname;if(path.startsWith('/api/'))calls.push(req.method()+' '+path)})
 return calls
}
async function expectReadable(hint:Locator,notice=false){
 await expect(hint).toBeVisible()
 const result=await hint.evaluate(element=>{
  const rgb=(value:string)=>value.match(/[\d.]+/g)?.map(Number)??[]
  const luminance=(channels:number[])=>{
   const [r,g,b]=channels.slice(0,3).map(n=>n/255).map(n=>n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4)
   return 0.2126*r+0.7152*g+0.0722*b
  }
  const color=getComputedStyle(element).color
  const backgrounds:number[][]=[]
  for(let node:Element|null=element;node;node=node.parentElement){
   const values=rgb(getComputedStyle(node).backgroundColor)
   if(values[3]!==0)backgrounds.push(values)
   if(values.length===3||values[3]===1)break
  }
  const blend=(base:number[],top:number[])=>base.map((n,i)=>n*(1-(top[3]??1))+top[i]*(top[3]??1))
  const surface=backgrounds.reverse().reduce(blend,[255,255,255])
  const text=luminance(blend(surface,rgb(color))),back=luminance(surface)
  return {color,ratio:(Math.max(text,back)+0.05)/(Math.min(text,back)+0.05)}
 })
 expect(result.ratio,'contrast on the rendered surface').toBeGreaterThanOrEqual(4.5)
 if(notice)expect(result.color).toBe('rgb(51, 65, 85)')
}
async function openMatrix(page:Page){
 await page.getByRole('button',{name:'Матрица потоков и атрибутов',exact:true}).click()
 return page.getByRole('dialog',{name:'Атрибуты потоков данных'})
}
async function installExample(page:Page,role:string,open=false){
 if(!open)await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/api/auth/mode')return route.fulfill({json:{open_access:open}})
  if(path==='/api/auth/me')return route.fulfill({json:{role,auth_kind:open?'open_access':'named_user',permissions:{flows:open?'write':'read'}}})
  if(path==='/api/data-attributes')return route.fulfill({json:[attr]})
  if(path==='/api/flow-data-uses')return route.fulfill({json:[use]})
  if(path==='/api/flows/'+syntheticFlow.id+'/data-map')return route.fulfill({json:{flow_id:syntheticFlow.id,attributes:[{...use,code:attr.code,name:attr.name,sensitivity:attr.sensitivity}]}})
  if(path==='/api/demo/attributes'&&open&&route.request().method()==='POST'){
   expect(route.request().headers().authorization).toBeUndefined()
   return route.fulfill({json:{added_attributes:2,added_mappings:1}})
  }
  if(route.request().method()!=='GET')return route.fulfill({status:403,json:{detail:'No writes in this fixture'}})
  return route.fulfill({json:publicDemoResponse(path)})
 })
}

for(const width of [320,1440]){
 test('demo explains the limits before form entry and file selection at '+width,async({page})=>{
  await page.setViewportSize({width,height:900})
  const calls=recordRequests(page)
  await page.goto('/systems')
  await expect(page.getByRole('button',{name:'Войти в рабочее пространство',exact:true})).toBeVisible()
  await expect(page.locator('.workspaceAccessNotice')).toContainText('Изменения не сохраняются')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  await page.getByRole('button',{name:'Создать ИС',exact:true}).click()
  const form=page.getByRole('dialog',{name:'Создать объект архитектуры'})
  const hint=form.getByRole('status')
  const input=form.getByRole('textbox',{name:'Название',exact:true})
  await expect(hint).toContainText('Изменения нельзя сохранить')
  await expectReadable(hint,true)
  expect((await hint.boundingBox())!.y).toBeLessThan((await input.boundingBox())!.y)
  await input.fill('Пробная вымышленная ИС')
  await expect(form.getByRole('button',{name:'Добавить'})).toBeDisabled()
  await form.getByRole('button',{name:'Закрыть'}).click()
  await page.getByLabel('Создать или импортировать',{exact:true}).click()
  await page.getByRole('button',{name:'Импорт КИС',exact:true}).click()
  const kis=page.getByRole('dialog',{name:'Импорт карточки ИС'})
  await expect(kis.getByRole('status')).toContainText('Файлы нельзя выбрать или отправить')
  await expectReadable(kis.getByRole('status'),true)
  await expect(kis.locator('input[type=file]')).toHaveCount(0)
  await kis.getByRole('button',{name:/Закрыть/}).click()
  await page.goto('/flows')
  const dialog=await openMatrix(page)
  await expectReadable(dialog.getByRole('status').filter({hasText:'Демонстрационный режим'}),true)
  await expectReadable(dialog.getByText('Справочник хранит определения полей',{exact:false}))
  await dialog.getByRole('tab',{name:/Справочник/}).click()
  await expect(dialog.getByRole('button',{name:'+ Атрибут',exact:true})).toHaveCount(0)
  expect(calls).toEqual(['GET /api/auth/mode','GET /api/auth/mode'])
 })
}

for(const role of ['viewer','engineer','security']){
 test('read-only flow grant permits catalogue, map and CSV, not writes: '+role,async({page})=>{
  await page.setViewportSize({width:role==='engineer'?390:1440,height:900})
  const calls=recordRequests(page)
  await installExample(page,role)
  await page.goto('/flows')
  const dialog=await openMatrix(page)
  await expectReadable(dialog.getByRole('status').filter({hasText:'Только просмотр'}),true)
  await expectReadable(dialog.getByText('Справочник хранит определения полей',{exact:false}))
  const download=page.waitForEvent('download')
  await dialog.getByRole('button',{name:'Скачать CSV'}).click()
  expect(await readFile((await (await download).path())!,'utf8')).toContain(attr.code)
  await dialog.getByRole('tab',{name:/Справочник/}).click()
  await expect(dialog.getByText(attr.name,{exact:true})).toBeVisible()
  await expect(dialog.getByRole('button',{name:'+ Атрибут',exact:true})).toHaveCount(0)
  await expect(dialog.getByRole('button',{name:'Редактировать',exact:true})).toHaveCount(0)
  await expect(dialog.getByRole('button',{name:/Загрузить демоатрибуты/})).toHaveCount(0)
  await dialog.getByRole('tab',{name:'Данные потока'}).click()
  await expect(dialog.getByText(attr.name,{exact:true})).toBeVisible()
  await expect(dialog.getByRole('button',{name:'Убрать из потока'})).toHaveCount(0)
  await expect(dialog.getByRole('heading',{name:'Привязать атрибут'})).toHaveCount(0)
  await page.goto('/systems')
  await page.getByRole('button',{name:'Демо: портал сотрудников',exact:true}).click()
  const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(passport).toBeVisible()
  await expect(passport.getByRole('button',{name:'Редактировать паспорт КИС'})).toHaveCount(0)
  expect(calls.every(call=>call.startsWith('GET '))).toBe(true)
 })
}

test('workspace writer saves an attribute and sees it after reload, without demo loading',async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/flows')
 let dialog=await openMatrix(page)
 await dialog.getByRole('tab',{name:/Справочник/}).click()
 await expect(dialog.getByRole('button',{name:/Загрузить демоатрибуты/})).toHaveCount(0)
 await dialog.getByRole('button',{name:'+ Атрибут',exact:true}).click()
 const code='qa.access.'+crypto.randomUUID().slice(0,8)
 await dialog.getByRole('textbox',{name:'Уникальный код'}).fill(code)
 await dialog.getByRole('textbox',{name:'Название',exact:true}).fill('Рабочий атрибут '+code)
 const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/data-attributes'&&r.request().method()==='POST')
 await dialog.getByRole('button',{name:'Сохранить атрибут',exact:true}).click()
 expect((await saved).status()).toBe(201)
 await expect(dialog.getByText('Атрибут сохранён',{exact:true})).toBeVisible()
 await page.reload()
 dialog=await openMatrix(page)
 await dialog.getByRole('tab',{name:/Справочник/}).click()
 await dialog.getByRole('searchbox',{name:'Поиск атрибутов'}).fill(code)
 await expect(dialog.getByText(code,{exact:true})).toBeVisible()
})

test('explicit server open-access mode offers real writes and demo loading without a named login',async({page})=>{
 const calls=recordRequests(page)
 await installExample(page,'admin',true)
 await page.goto('/flows')
 await expect(page.getByText('Доступ без пароля',{exact:true})).toBeVisible()
 await expect(page.locator('.workspaceAccessNotice')).toContainText('Изменения записываются в реестр')
 const dialog=await openMatrix(page)
 await dialog.getByRole('tab',{name:/Справочник/}).click()
 await expect(dialog.getByRole('button',{name:'+ Атрибут',exact:true})).toBeVisible()
 await dialog.getByRole('button',{name:/Загрузить демоатрибуты/}).click()
 await expect(dialog.getByRole('status').filter({hasText:'Демо загружено: 2 новых атрибутов'})).toBeVisible()
 expect(calls.filter(call=>!call.startsWith('GET '))).toEqual(['POST /api/demo/attributes'])
 await dialog.getByRole('button',{name:'Закрыть справочник'}).click()
 await page.getByLabel('Создать или импортировать',{exact:true}).click()
 await page.getByRole('button',{name:'Импорт КИС',exact:true}).click()
 await expect(page.getByRole('dialog',{name:'Импорт карточки ИС'}).locator('input[type=file]')).toBeVisible()
})
