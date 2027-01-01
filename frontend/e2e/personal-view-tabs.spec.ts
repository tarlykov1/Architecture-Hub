import {test,expect,type Page,type BrowserContext} from '@playwright/test'
import {randomUUID} from 'node:crypto'

async function open(page:Page,width:number){
  await page.setViewportSize({width,height:900})
  await page.goto('/systems')
  await menu(page)
  await expect(page.getByRole('button',{name:'Сохранить вид',exact:true})).toBeEnabled()
}
async function menu(page:Page){
  const button=page.getByRole('button',{name:/Сохранённые виды/})
  const filters=page.getByRole('button',{name:/^Фильтры/})
  if((page.viewportSize()?.width||1440)<=700){
    await expect(filters).toBeVisible()
    if(await filters.getAttribute('aria-expanded')==='false')await filters.click()
  }
  await expect(button).toBeVisible()
  if(await button.getAttribute('aria-expanded')!=='true')await button.click()
}
const query=(p:Page)=>p.getByRole('textbox',{name:'Фильтр по названию'})
const selector=(p:Page)=>p.getByRole('combobox',{name:'Сохранённое представление'})
async function save(page:Page,name:string,filter:string){
  await query(page).fill(filter)
  await menu(page)
  page.once('dialog',dialog=>dialog.accept(name))
  await page.getByRole('button',{name:'Сохранить вид',exact:true}).click()
  await expect(selector(page).locator('option:checked')).toHaveText(name)
  const href=await page.getByRole('link',{name:'Ссылка на личный вид'}).getAttribute('href')
  expect(href).toMatch(/\?personalView=[0-9a-f-]+$/)
  return href!
}
async function identity(context:BrowserContext){
  const id=randomUUID()
  await context.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await context.route('**/api/auth/me',route=>route.fulfill({json:{id,username:'synthetic',display_name:'Synthetic',role:'admin',auth_kind:'named_user'}}))
  // These tests target the browser-local store, not backend throughput.
  // Use two exact synthetic registry records so unrelated preceding CI
  // tests cannot turn two simultaneous tabs into a large-registry benchmark.
  const systems=['QA-WORK alpha','QA-WORK beta'].map(name=>({id:randomUUID(),name,kind:'system',status:'active',description:'',attributes:{}}))
  await context.route('**/api/objects',route=>route.fulfill({json:systems}))
  for(const collection of ['relations','diagrams','infra','flows','networks','network-interfaces','business/categories','business/processes','business/system-links']){
    await context.route('**/api/'+collection,route=>route.fulfill({json:[]}))
  }
  return id
}
for(const width of [1440,390])test('personal views saved from two already-open tabs both retain exact UUID bookmarks at '+width,async({page,context})=>{
  await identity(context)
  const other=await context.newPage()
  await open(page,width)
  await open(other,width)
  const a=await save(page,'Вид A','QA-WORK alpha')
  const b=await save(other,'Вид B','QA-WORK beta')
  expect(a).not.toBe(b)
  await page.goto(a)
  await expect(query(page)).toHaveValue('QA-WORK alpha')
  await expect(page.getByRole('button',{name:'QA-WORK alpha',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'QA-WORK beta',exact:true})).toHaveCount(0)
  await other.goto(b)
  await expect(query(other)).toHaveValue('QA-WORK beta')
  await expect(other.getByRole('button',{name:'QA-WORK beta',exact:true})).toBeVisible()
  await expect(other.getByRole('button',{name:'QA-WORK alpha',exact:true})).toHaveCount(0)
  await menu(page)
  await expect(selector(page).getByRole('option',{name:'Вид B',exact:true})).toHaveCount(1)
  await menu(other)
  await expect(selector(other).getByRole('option',{name:'Вид A',exact:true})).toHaveCount(1)
})

for(const width of [1440,390])test('deleting a personal view in one tab is not undone by a different save at '+width,async({page,context})=>{
  await identity(context)
  await open(page,width)
  const a=await save(page,'Удаляемый вид','QA-WORK deleted')
  const other=await context.newPage()
  await open(other,width)
  await expect(selector(other).getByRole('option',{name:'Удаляемый вид',exact:true})).toHaveCount(1)
  await page.getByRole('button',{name:'Удалить вид',exact:true}).click()
  await expect(selector(page).getByRole('option',{name:'Удаляемый вид',exact:true})).toHaveCount(0)
  const b=await save(other,'Другой вид','QA-WORK retained')
  await page.goto(a)
  await expect(page.getByRole('alert').filter({hasText:'Личный вид не найден'})).toBeVisible()
  await expect(query(page)).toHaveValue('')
  await other.goto(b)
  await expect(query(other)).toHaveValue('QA-WORK retained')
})

test('same-owner tab lists refresh on a storage event and remove an invalid bookmark selection',async({page,context})=>{
  await identity(context)
  const other=await context.newPage()
  await open(page,1440)
  await open(other,1440)
  const a=await save(page,'Вид для удаления','QA-WORK alpha')
  await expect(selector(other).getByRole('option',{name:'Вид для удаления',exact:true})).toHaveCount(1)
  await selector(other).selectOption({label:'Вид для удаления'})
  await expect(query(other)).toHaveValue('QA-WORK alpha')
  await expect(other).toHaveURL(/personalView=/)
  await page.getByRole('button',{name:'Удалить вид',exact:true}).click()
  await expect(other).not.toHaveURL(/personalView=/)
  await menu(other)
  await expect(selector(other).getByRole('option',{name:'Вид для удаления',exact:true})).toHaveCount(0)
  await expect(other.getByRole('button',{name:'Удалить вид',exact:true})).toBeDisabled()
  await other.goto(a)
  await expect(other.getByRole('alert').filter({hasText:'Личный вид не найден'})).toBeVisible()
})

test('simultaneous personal saves wait for the owner lock and preserve both bookmarks',async({page,context})=>{
  const id=await identity(context)
  const other=await context.newPage()
  await open(page,1440)
  await open(other,1440)
  const key='architecture-hub:views:v2:account:'+id
  // Hold the real origin-scoped Web Lock so both UI saves queue deterministically.
  await page.evaluate(key=>new Promise<void>(resolve=>{
    void navigator.locks.request(key,()=>new Promise<void>(release=>{
      ;(window as Window & {releasePersonalLock?:()=>void}).releasePersonalLock=release
      resolve()
    }))
  }),key)
  try{
    await query(page).fill('QA-WORK simultaneous alpha')
    await query(other).fill('QA-WORK simultaneous beta')
    page.once('dialog',d=>d.accept('Одновременный A'))
    other.once('dialog',d=>d.accept('Одновременный B'))
    await Promise.all([page.getByRole('button',{name:'Сохранить вид',exact:true}).click(),other.getByRole('button',{name:'Сохранить вид',exact:true}).click()])
    await expect.poll(()=>page.evaluate(async key=>(await navigator.locks.query()).pending?.filter(l=>l.name===key).length,key)).toBe(2)
    expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBeNull()
  } finally{
    await page.evaluate(()=>(window as Window & {releasePersonalLock?:()=>void}).releasePersonalLock?.())
  }
  await expect(selector(page).locator('option:checked')).toHaveText('Одновременный A')
  await expect(selector(other).locator('option:checked')).toHaveText('Одновременный B')
  const a=await page.getByRole('link',{name:'Ссылка на личный вид'}).getAttribute('href')
  const b=await other.getByRole('link',{name:'Ссылка на личный вид'}).getAttribute('href')
  expect(a).toMatch(/personalView=/);expect(b).toMatch(/personalView=/);expect(a).not.toBe(b)
  await page.goto(a!)
  await expect(query(page)).toHaveValue('QA-WORK simultaneous alpha')
  await other.goto(b!)
  await expect(query(other)).toHaveValue('QA-WORK simultaneous beta')
})

test('sequential saves remain fresh when Web Locks are unavailable',async({page,context})=>{
  await identity(context)
  await context.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}))
  const other=await context.newPage()
  await open(page,1440)
  await open(other,1440)
  const a=await save(page,'Fallback A','QA-WORK fallback alpha')
  const b=await save(other,'Fallback B','QA-WORK fallback beta')
  await page.goto(a)
  await expect(query(page)).toHaveValue('QA-WORK fallback alpha')
  await other.goto(b)
  await expect(query(other)).toHaveValue('QA-WORK fallback beta')
})

test('a queued personal save cannot write after its named browser session changes',async({page,context})=>{
  const id=await identity(context)
  await open(page,1440)
  const key='architecture-hub:views:v2:account:'+id
  await page.evaluate(key=>new Promise<void>(resolve=>{
    void navigator.locks.request(key,()=>new Promise<void>(release=>{
      ;(window as Window & {releasePersonalLock?:()=>void}).releasePersonalLock=release
      resolve()
    }))
  }),key)
  try{
    await query(page).fill('QA-WORK queued private filter')
    page.once('dialog',d=>d.accept('Отложенный личный вид'))
    await page.getByRole('button',{name:'Сохранить вид',exact:true}).click()
    await expect.poll(()=>page.evaluate(async key=>(await navigator.locks.query()).pending?.filter(l=>l.name===key).length,key)).toBe(1)
    await page.getByRole('button',{name:'Выйти',exact:true}).click()
    await expect(page.getByText('Демонстрационный режим · Вымышленные данные.',{exact:false})).toBeVisible()
  } finally{
    await page.evaluate(()=>(window as Window & {releasePersonalLock?:()=>void}).releasePersonalLock?.())
  }
  await expect.poll(()=>page.evaluate(async key=>{const state=await navigator.locks.query();return [...(state.held||[]),...(state.pending||[])].filter(l=>l.name===key).length},key)).toBe(0)
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBeNull()
  expect(await page.evaluate(()=>localStorage.getItem('architecture-hub:views:v2:demo'))).toBeNull()
})

test('malformed personal view storage is not silently replaced during save',async({page,context})=>{
  const id=await identity(context)
  await open(page,1440)
  const key='architecture-hub:views:v2:account:'+id
  const corrupted='[{"id":"incomplete synthetic value"}]'
  await page.evaluate(({key,corrupted})=>localStorage.setItem(key,corrupted),{key,corrupted})
  await query(page).fill('QA-WORK attempted overwrite')
  page.once('dialog',d=>d.accept('Новый вид'))
  await page.getByRole('button',{name:'Сохранить вид',exact:true}).click()
  await expect(page.getByRole('alert').filter({hasText:'Не удалось сохранить представление'})).toBeVisible()
  expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe(corrupted)
  await expect(page.getByRole('link',{name:'Ссылка на личный вид'})).toHaveCount(0)
})

test('the 30-view limit never silently invalidates an existing UUID bookmark',async({page,context})=>{
  const id=await identity(context)
  await open(page,1440)
  const key='architecture-hub:views:v2:account:'+id
  const views=Array.from({length:30},(_,i)=>({id:randomUUID(),name:'Личный вид '+i,config:{layer:'systems',query:'QA-WORK original '+i,kind:'all',verification:'all',pd:'all',protection:'all'}}))
  await page.evaluate(({key,views})=>localStorage.setItem(key,JSON.stringify(views)),{key,views})
  await page.goto('/systems?personalView='+views[0].id)
  await expect(query(page)).toHaveValue(views[0].config.query)
  await menu(page)
  await query(page).fill('QA-WORK new above limit')
  page.once('dialog',d=>d.accept('Новый вид сверх лимита'))
  await page.getByRole('button',{name:'Сохранить вид',exact:true}).click()
  await expect(page.getByRole('alert').filter({hasText:'Достигнут лимит 30 личных видов'})).toBeVisible()
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!),key)).toEqual(views)
  const same=await save(page,views[0].name,'QA-WORK updated at capacity')
  expect(same).toBe('/systems?personalView='+views[0].id)
  await page.goto(same)
  await expect(query(page)).toHaveValue('QA-WORK updated at capacity')
  const persisted=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!),key)
  expect(persisted).toHaveLength(30)
  expect(persisted.map((v:{id:string})=>v.id).sort()).toEqual(views.map(v=>v.id).sort())
})
