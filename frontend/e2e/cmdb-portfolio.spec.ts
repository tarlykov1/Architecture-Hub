import {test as base,expect,request as apiRequest,type APIRequestContext} from '@playwright/test'
import {spawn} from 'node:child_process'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'

const adminToken='portfolio-browser-admin-fixture-1234567890'
const viewerToken='portfolio-browser-viewer-fixture-123456789'
const test=base.extend<{portfolio:APIRequestContext}>({
  // Portfolio opt-in changes the global application class. Give each test its
  // own real backend and SQLite so no parallel suite can invalidate a passport.
  portfolio:async({page},use)=>{
    const dir=await mkdtemp(join(tmpdir(),'ah-portfolio-'))
    const root=resolve(process.cwd(),'..')
    const python=existsSync(join(root,'.venv/bin/python'))?join(root,'.venv/bin/python'):'python'
    const server=spawn(python,['-m','uvicorn','app.main:app','--host','127.0.0.1','--port','0'],{
      cwd:root,env:{...process.env,PYTHONPATH:join(root,'backend'),DATABASE_URL:'sqlite:///'+join(dir,'portfolio.db'),
        ARCH_HUB_ACCESS_KEYS:JSON.stringify({[adminToken]:'admin',[viewerToken]:'viewer'}),ARCH_HUB_OPEN_ACCESS:'false'},
      stdio:['ignore','pipe','pipe']
    })
    let output=''
    const api=await new Promise<string>((done,fail)=>{
      const timer=setTimeout(()=>fail(new Error('Isolated portfolio backend did not start')),10000)
      const collect=(chunk:Buffer)=>{
        output=(output+chunk.toString()).slice(-4000)
        const match=output.match(/Uvicorn running on http:\/\/127\.0\.0\.1:(\d+)/)
        if(match){clearTimeout(timer);done('http://127.0.0.1:'+match[1])}
      }
      server.stderr.on('data',collect);server.stdout.on('data',collect)
      server.once('error',error=>{clearTimeout(timer);fail(error)})
      server.once('exit',code=>{clearTimeout(timer);fail(new Error('Isolated backend exited: '+code+' '+output))})
    }).catch(async error=>{server.kill();await rm(dir,{recursive:true,force:true});throw error})
    const context=await apiRequest.newContext({baseURL:api,extraHTTPHeaders:{Authorization:'Bearer '+adminToken}})
    await page.route('**/api/**',async route=>{
      const original=new URL(route.request().url())
      const response=await route.fetch({url:api+original.pathname+original.search})
      await route.fulfill({response})
    })
    try{await use(context)}
    finally{
      await context.dispose()
      if(server.exitCode===null){const exited=new Promise<void>(done=>server.once('exit',()=>done()));server.kill();await exited}
      await rm(dir,{recursive:true,force:true})
    }
  }
})
async function makeSystem(api:APIRequestContext,name:string){
  const res=await api.post('/api/objects',{data:{name,kind:'system',status:'planned'}})
  expect(res.status(),await res.text()).toBe(201)
  return res.json() as Promise<{id:string;name:string}>
}
async function openPortfolio(page:import('@playwright/test').Page,width:number,token:string){
  await page.setViewportSize({width,height:844})
  await page.addInitScript(value=>sessionStorage.setItem('architecture-hub:access-token:session',value),token)
  await page.goto('/systems')
  await page.getByRole('button',{name:'Качество данных CMDB',exact:true}).click()
  await page.getByRole('region',{name:'Качество данных CMDB'}).getByRole('button',{name:'Портфель ИС'}).click()
  return page.getByRole('region',{name:'Ассессмент портфеля ИС'})
}
for(const width of [1440,390])test('Portfolio explicit opt-in, exact canonical assessment, unknown and CSV at '+width,async({page,portfolio:api})=>{
  const stamp='QA-WORK Portfolio '+width
  const system=await makeSystem(api,stamp+' A')
  const unknown=await makeSystem(api,stamp+' B')
  const panel=await openPortfolio(page,width,adminToken)
  await expect(panel).toContainText('не настроено')
  const row=panel.getByRole('row').filter({hasText:'system:'+system.id})
  const other=panel.getByRole('row').filter({hasText:'system:'+unknown.id})
  await expect(row).toContainText('Оценено 0 из 5')
  await expect(other).toContainText('Не оценено')
  await panel.getByRole('textbox',{name:'Причина настройки'}).fill('Synthetic portfolio opt-in')
  page.once('dialog',async dialog=>{expect(dialog.message()).toContain('повторного подтверждения');await dialog.accept()})
  await panel.getByRole('button',{name:'Добавить поля оценки'}).click()
  await expect(panel).toContainText('Поля оценки добавлены')
  await expect(panel.getByRole('button',{name:'Добавить поля оценки'})).toHaveCount(0)
  const schema=await (await api.get('/api/cmdb/classes')).json()
  const appClass=schema.classes.find((c:{id:string})=>c.id==='application')
  expect(appClass.fields.map((f:{key:string})=>f.key)).toEqual(['portfolio_technical_fit','portfolio_functional_fit','portfolio_redundancy'])
  expect(appClass.required).not.toContain('portfolio_technical_fit')
  await row.getByRole('button',{name:system.name,exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Паспорт КЕ '+system.name})
  await expect(dialog).toContainText('system:'+system.id)
  await dialog.getByRole('button',{name:'Редактировать данные КЕ'}).click()
  await dialog.getByRole('combobox',{name:'Жизненный цикл КЕ'}).selectOption('active')
  await dialog.getByRole('textbox',{name:'Владелец',exact:true}).fill('Portfolio owner')
  await dialog.getByRole('textbox',{name:'Технический ответственный'}).fill('Platform team')
  await dialog.getByRole('combobox',{name:'Критичность'}).selectOption('critical')
  await dialog.getByRole('combobox',{name:'Техническое соответствие'}).selectOption('Частично соответствует')
  await dialog.getByRole('combobox',{name:'Функциональное соответствие'}).selectOption('Соответствует')
  await dialog.getByRole('combobox',{name:'Дублирование функций'}).selectOption('Возможное дублирование')
  await dialog.getByRole('textbox',{name:'Причина изменения'}).fill('Explicit synthetic assessment')
  await dialog.getByRole('button',{name:'Сохранить паспорт КЕ'}).click()
  await expect(dialog).toContainText('версия 1')
  await dialog.getByRole('textbox',{name:'Основание проверки'}).fill('Synthetic evidence reviewed with owner')
  await dialog.getByRole('button',{name:'Подтвердить актуальность'}).click()
  await expect(dialog).toContainText('версия 2')
  await dialog.getByRole('button',{name:'Закрыть паспорт КЕ'}).click()
  // The exact report stays open behind the passport and reloads after close.
  await expect(row).toContainText('Оценено 5 из 5')
  await panel.getByRole('button',{name:'Обновить портфель'}).click()
  await expect(row).toContainText('Оценено 5 из 5')
  await expect(row).toContainText('Частично соответствует')
  await expect(row).toContainText('Возможное дублирование')
  await expect(row).toContainText('Подтверждена')
  await expect(other).toContainText('Оценено 0 из 5')
  await panel.getByRole('combobox',{name:'Фильтр портфеля ИС'}).selectOption('redundancy')
  await expect(row).toBeVisible()
  await expect(other).toHaveCount(0)
  const pending=page.waitForEvent('download')
  await panel.getByRole('button',{name:'Экспорт CSV (1)'}).click()
  const download=await pending
  const csv=await readFile((await download.path())!,'utf8')
  expect(csv).toContain('system:'+system.id)
  expect(csv).not.toContain('system:'+unknown.id)
  expect(csv).toContain('Возможное дублирование')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  const canonical=(await (await api.get('/api/objects')).json()).find((x:{id:string})=>x.id===system.id)
  expect(canonical.status).toBe('planned')
})
test('Portfolio viewer cannot install schema or edit assessment',async({page,portfolio:api})=>{
  const system=await makeSystem(api,'QA-WORK Read-only portfolio')
  const panel=await openPortfolio(page,390,viewerToken)
  await expect(panel).toContainText('Для настройки войдите как администратор')
  await expect(panel.getByRole('button',{name:'Добавить поля оценки'})).toHaveCount(0)
  await panel.getByRole('button',{name:system.name,exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Паспорт КЕ '+system.name})
  await expect(dialog).toContainText('Паспорт КЕ доступен только для просмотра')
  await expect(dialog.getByRole('button',{name:'Редактировать данные КЕ'})).toHaveCount(0)
})
