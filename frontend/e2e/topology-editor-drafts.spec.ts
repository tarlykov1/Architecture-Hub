import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

const items=[
 {id:'qa-vm-a',system_id:'qa-system',kind:'vm',name:'Компонент А',details:{}},
 {id:'qa-vm-b',system_id:'qa-system',kind:'vm',name:'Компонент Б',details:{}},
]
const cases=[
 {name:'сеть',dialog:'Редактор сети',create:/Создать сеть/,field:'Название',save:'Сохранить сеть',api:'/api/networks',mobile:700},
 {name:'поток',dialog:'Редактор потока данных',create:/Создать поток/,field:'Название',save:'Сохранить поток',api:'/api/flows',mobile:720},
 {name:'интерфейс',dialog:'Настройка сети компонента',create:/Интерфейс/,field:'Имя интерфейса',save:'Сохранить сеть компонента',api:'/api/network-interfaces',mobile:390},
] as const

for(const scenario of cases)test(`Черновик топологии: ${scenario.name}`,async({page})=>{
 await page.setViewportSize({width:1280,height:840})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 let rows:object[]=[]
 let writes=0
 let releaseSave!:()=>void
 const pending=new Promise<void>(resolve=>{releaseSave=resolve})
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(path===scenario.api&&req.method()==='POST'){
   writes++
   if(writes===1){
    await pending
    return route.fulfill({status:422,json:{detail:'Изолированная ошибка сохранения'}})
   }
   const result={...req.postDataJSON(),id:'qa-created'}
   rows=[result]
   return route.fulfill({status:201,json:result})
  }
  const responses:Record<string,unknown>={
   '/api/auth/me':{role:'admin',auth_kind:'development'},
   '/api/objects':[{id:'qa-system',kind:'system',name:'Тестовая ИС',status:'active',attributes:{}}],
   '/api/infra':items,'/api/networks':[],'/api/flows':[],'/api/network-interfaces':[],
  }
  return route.fulfill({json:path===scenario.api?rows:(responses[path]??publicDemoResponse(path))})
 })
 await page.goto('/topology?component='+items[0].id)
 await page.getByRole('button',{name:'Редактировать топологию',exact:true}).click()
 const finish=page.getByRole('button',{name:'Завершить редактирование',exact:true})
 const inspector=page.getByRole('complementary',{name:'Выбранный объект топологии'})
 if(scenario.name==='интерфейс')await inspector.getByRole('button',{name:'Сеть',exact:true}).click()
 const entry=(scenario.name==='интерфейс'?inspector:page.getByRole('group',{name:'Управление топологией'})).getByRole('button',{name:scenario.create})
 const editor=page.getByRole('dialog',{name:scenario.dialog})
 const close=editor.getByRole('button',{name:'Закрыть',exact:true})
 const field=editor.getByRole('textbox',{name:scenario.field,exact:true})
 const draft=page.locator('.topologyWorkspace')
 const confirm=async(action:()=>Promise<unknown>,accept:boolean)=>{
  const dialog=page.waitForEvent('dialog',{timeout:5000})
  await Promise.all([action(),dialog.then(async d=>{
   expect(d.type()).toBe('confirm')
   expect(d.message()).toContain('несохранённые изменения')
   if(accept)await d.accept();else await d.dismiss()
  })])
 }
 await entry.click()
 const initial=await field.inputValue()
 await expect(draft).toHaveAttribute('data-workspace-draft','false')
 await close.click()
 await expect(editor).toHaveCount(0)

 await entry.click()
 await field.fill('Черновик')
 await field.fill(initial)
 await expect(draft).toHaveAttribute('data-workspace-draft','false')
 await page.keyboard.press('Escape')
 await expect(editor).toHaveCount(0)

 await entry.click()
 await field.fill('Останется после отмены')
 await expect(draft).toHaveAttribute('data-workspace-draft','true')
 await page.setViewportSize({width:scenario.mobile,height:820})
 await confirm(()=>field.press('Escape'),false)
 await confirm(()=>close.click(),false)
 await expect(field).toHaveValue('Останется после отмены')
 await page.setViewportSize({width:scenario.mobile<=700?701:721,height:820})
 await confirm(()=>page.locator('.topologyNicBackdrop').click({position:{x:4,y:10}}),false)
 // The overlay covers the toolbar; dispatch invokes its explicit exit action.
 await confirm(()=>finish.dispatchEvent('click'),true)
 await expect(editor).toHaveCount(0)
 await expect(draft).toHaveAttribute('data-workspace-draft','false')
 expect(writes).toBe(0)

 await page.setViewportSize({width:1280,height:840})
 await page.getByRole('button',{name:'Редактировать топологию',exact:true}).click()
 await entry.click()
 await field.fill('Сохранённая запись')
 if(scenario.name==='поток'){
  await editor.getByRole('combobox',{name:'Источник',exact:true}).selectOption(items[0].id)
  await editor.getByRole('combobox',{name:'Получатель',exact:true}).selectOption(items[1].id)
 }
 const save=editor.getByRole('button',{name:scenario.save,exact:true})
 await save.click()
 await expect(close).toBeDisabled()
 await expect(field).toBeDisabled()
 await page.keyboard.press('Escape')
 await expect(editor).toBeVisible()
 releaseSave()
 await expect(editor.getByRole('alert')).toContainText('Изолированная ошибка сохранения')
 await expect(field).toHaveValue('Сохранённая запись')
 await save.click()
 await expect(editor).toHaveCount(0)
 await expect(draft).toHaveAttribute('data-workspace-draft','false')
 expect(writes).toBe(2)
 expect(rows).toMatchObject([{name:'Сохранённая запись'}])

 if(scenario.name==='сеть'){
  await page.goto('/networks')
  const nav=page.getByRole('navigation',{name:'Представления сетей'})
  await expect(page).toHaveURL(/\/networks$/)
  await nav.getByRole('button',{name:'Топология',exact:true}).click()
  await expect(page).toHaveURL(/\/topology$/)
  await page.getByRole('button',{name:'Редактировать топологию',exact:true}).click()
  await entry.click()
  await field.fill('Черновик при возврате')
  await expect(draft).toHaveAttribute('data-workspace-draft','true')
  const back=()=>page.goBack()
  await confirm(back,false)
  await expect(page).toHaveURL(/\/topology$/)
  await expect(field).toHaveValue('Черновик при возврате')
  await confirm(back,true)
  await expect(page).toHaveURL(/\/networks$/)
  await expect(editor).toHaveCount(0)
  expect(writes).toBe(2)
 }
})
