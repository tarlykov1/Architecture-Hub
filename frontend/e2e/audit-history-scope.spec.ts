import {expect,test} from '@playwright/test'

test.describe.configure({retries:0})

test('AH-QA-09: journal defaults to this IS and full history is explicit',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001'
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json()).id as string
  }
  const suffix=String(Date.now())
  const first=await create('/api/objects',{kind:'system',name:'QA-WORK-HISTORY-A-'+suffix})
  const second=await create('/api/objects',{kind:'system',name:'QA-WORK-HISTORY-B-'+suffix})
  await create('/api/infra',{system_id:first,kind:'vm',name:'QA-WORK-A-existing'})
  await create('/api/infra',{system_id:second,kind:'vm',name:'QA-WORK-B-existing'})
  async function audit(system_id:string,label:string) {
    const response=await page.request.post(api+'/api/board/commit',{data:{
      reason:'QA-WORK-'+label+'-'+suffix,changes:[{
        action:'create_vm',id:crypto.randomUUID(),system_id,kind:'vm',name:'QA-WORK-VM-'+label,
      }],
    }})
    expect(response.status(),await response.text()).toBe(200)
  }
  await audit(first,'alpha')
  await audit(second,'beta')

  await page.goto('/components?system='+first)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  await board.getByRole('button',{name:'История изменений'}).click()
  const dialog=page.getByRole('dialog',{name:'Журнал изменений архитектуры'})
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button',{name:'Текущая ИС'})).toHaveAttribute('aria-pressed','true')
  await expect(dialog).toContainText('QA-WORK-alpha-'+suffix)
  await expect(dialog).not.toContainText('QA-WORK-beta-'+suffix)

  await dialog.getByRole('button',{name:'Весь журнал'}).click()
  await expect(dialog.getByRole('button',{name:'Весь журнал'})).toHaveAttribute('aria-pressed','true')
  await expect(dialog).toContainText('QA-WORK-beta-'+suffix)
  await dialog.getByRole('button',{name:'Текущая ИС'}).click()
  await expect(dialog).not.toContainText('QA-WORK-beta-'+suffix)
  await expect(dialog).toContainText('QA-WORK-alpha-'+suffix)
})

for(const width of [390,1440])test(`AH-QA-09: history scope survives delayed responses, dismissal and retry at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:840})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001'
  const response=await page.request.post(api+'/api/objects',{data:{kind:'system',name:'QA-WORK-HISTORY-RACE-'+Date.now()}})
  expect(response.status(),await response.text()).toBe(201)
  const system=(await response.json()).id as string
  const entry=(reason:string)=>({id:reason,timestamp:'2026-12-09T12:00:00Z',reason,changes:[]})
  let failCurrentOnce=false
  let releaseAll:()=>void=()=>{}
  let fullRequested:()=>void=()=>{}
  const allRequested=()=>new Promise<void>(resolve=>{fullRequested=resolve})
  await page.route('**/api/board/audit?*',async route=>{
    const scope=new URL(route.request().url()).searchParams.get('system_id')
    if(!scope){
      const wait=new Promise<void>(resolve=>{releaseAll=resolve})
      fullRequested()
      await wait
    }
    if(scope===system&&failCurrentOnce){
      failCurrentOnce=false
      await route.fulfill({status:503,json:{detail:'QA-WORK-unavailable'}})
      return
    }
    await route.fulfill({json:[entry(scope===system?'QA-WORK-current-entry':'QA-WORK-global-entry')]})
  })

  await page.goto('/components?system='+system)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const dialog=page.getByRole('dialog',{name:'Журнал изменений архитектуры'})
  const open=board.getByRole('button',{name:'История изменений'})
  const whole=dialog.getByRole('button',{name:'Весь журнал'})
  const current=dialog.getByRole('button',{name:'Текущая ИС'})
  const back=dialog.getByRole('button',{name:'Вернуться к редактированию'})
  await open.click()
  await expect(dialog).toContainText('QA-WORK-current-entry')

  const first=allRequested()
  await whole.click()
  await first
  await expect(dialog.getByRole('status')).toHaveText('Загружаем журнал…')
  await expect(dialog).not.toContainText('QA-WORK-current-entry')
  await current.click()
  await expect(current).toHaveAttribute('aria-pressed','true')
  await expect(dialog).toContainText('QA-WORK-current-entry')
  const late=page.waitForEvent('requestfinished',r=>r.url().includes('/api/board/audit?')&&!r.url().includes('system_id'))
  releaseAll()
  await late
  // The browser already received the superseded response; allow React to paint.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  await expect(dialog).toContainText('QA-WORK-current-entry')
  await expect(dialog).not.toContainText('QA-WORK-global-entry')

  const second=allRequested()
  await whole.click()
  await second
  if(width===390)await back.click()
  else await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(open).toBeFocused()
  const afterClose=page.waitForEvent('requestfinished',r=>r.url().includes('/api/board/audit?')&&!r.url().includes('system_id'))
  releaseAll()
  await afterClose
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  await expect(dialog).toBeHidden()
  failCurrentOnce=true
  await open.click()
  await expect(current).toHaveAttribute('aria-pressed','true')
  await expect(dialog.getByRole('alert')).toHaveText('Не удалось загрузить журнал.')
  await expect(dialog).not.toContainText('По этой ИС изменений пока нет.')
  await dialog.getByRole('button',{name:'Повторить',exact:true}).click()
  await expect(dialog).toContainText('QA-WORK-current-entry')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})
