import {expect,test} from '@playwright/test'

for(const trigger of ['close','escape','pane','switch','tool'] as const)test('AH-QA-08 board: preserve flow fields on '+trigger,async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001/api'
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return await response.json()
  }
  const system=await create('/objects',{name:'QA-WORK-Board guard '+crypto.randomUUID(),kind:'system'})
  const source=await create('/infra',{system_id:system.id,name:'QA-WORK-Source',kind:'vm'})
  const target=await create('/infra',{system_id:system.id,name:'QA-WORK-Target',kind:'vm'})
  const original=await create('/flows',{source_id:source.id,target_id:target.id,name:'QA-WORK-Flow',protocol:'HTTPS',port:'443'})
  const sibling=await create('/flows',{source_id:source.id,target_id:target.id,name:'QA-WORK-Other flow',protocol:'HTTPS',port:'9443'})

  await page.goto('/flows?system='+system.id)
  await page.getByRole('button',{name:'Редактор потоков',exact:true}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const toolbar=board.getByRole('toolbar',{name:'Инструменты архитектуры'})
  const picker=board.getByLabel('Выбрать поток на схеме')
  const tool=toolbar.getByRole('button',{name:'→ Поток'})
  await tool.click()
  await picker.selectOption(original.id)
  const form=board.getByRole('form',{name:'Редактирование существующего потока'})
  const port=form.getByLabel('Порт',{exact:true})
  const decision=page.getByRole('alertdialog',{name:'Сохранить изменения потока?'})
  const dismiss=async()=>{
    if(trigger==='close') await form.getByRole('button',{name:'Закрыть редактирование потока'}).click()
    if(trigger==='escape') await port.press('Escape')
    if(trigger==='pane') await board.locator('.react-flow__pane').click({position:{x:12,y:80}})
    if(trigger==='switch') await picker.selectOption(sibling.id)
    if(trigger==='tool') await toolbar.getByRole('button',{name:'Курсор / перемещение'}).click()
  }
  await port.fill('8443')
  await dismiss()
  await expect(decision).toBeVisible()
  await decision.getByRole('button',{name:'Продолжить редактирование'}).click()
  await expect(port).toHaveValue('8443')
  await expect(picker).toHaveValue(original.id)
  await dismiss()
  if(trigger==='pane'||trigger==='switch'){
    await decision.getByRole('button',{name:'Отбросить',exact:true}).click()
  }else{
    await decision.getByRole('button',{name:'Сохранить в черновик',exact:true}).click()
  }
  await expect(decision).toHaveCount(0)
  if(trigger==='switch')await expect(picker).toHaveValue(sibling.id)
  else await expect(form).toHaveCount(0)
  const read=async()=>((await (await page.request.get(api+'/flows')).json()) as Array<{id:string}>)
    .filter(flow=>flow.id===original.id||flow.id===sibling.id).sort((a,b)=>a.id.localeCompare(b.id))
  const unchanged=[original,sibling].sort((a,b)=>a.id.localeCompare(b.id))
  expect(await read()).toEqual(unchanged)
  if(trigger==='tool')await tool.click()
  await picker.selectOption(original.id)
  const discarded=trigger==='pane'||trigger==='switch'
  await expect(port).toHaveValue(discarded?'443':'8443')
  await form.getByRole('button',{name:'Закрыть редактирование потока'}).click()
  await expect(form).toHaveCount(0)
  await expect(decision).toHaveCount(0)
  expect(await read()).toEqual(unchanged)
})
