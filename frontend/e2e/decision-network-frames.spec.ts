import {expect,test} from '@playwright/test'
const api='http://127.0.0.1:8001/api'
for(const width of [1440,390])test('AH-05-02: network frame is presentation only, persisted with undo at '+width,async({page,request})=>{
 const tag='QA-FRAME-'+crypto.randomUUID().slice(0,8)
 const create=async(path:string,data:object)=>{
  const response=await request.post(api+path,{data});expect(response.status(),await response.text()).toBe(201)
  return response.json() as Promise<{id:string}>
 }
 const anchor=await create('/objects',{kind:'system',name:tag+' IS'})
 const decision=await create('/technical-decisions',{title:tag,system_id:anchor.id})
 const component=crypto.randomUUID(),other=crypto.randomUUID(),segment=crypto.randomUUID(),nic=crypto.randomUUID(),flow=crypto.randomUUID()
 const uri=api+'/technical-decisions/'+decision.id
 const geometry={x:-100,y:-100,width:680,height:400}
 const seeded=await request.put(uri,{data:{expected_revision:1,title:tag,proposed_vms:[
  {id:component,system_id:anchor.id,name:tag+' VM',kind:'vm',x:0,y:30},
  {id:other,system_id:anchor.id,name:tag+' peer',kind:'vm',x:305,y:30}
 ],proposed_flows:[{id:flow,name:tag+' exchange',source_id:component,target_id:other,protocol:'HTTPS',port:'443'}],existing_changes:[
  {id:segment,kind:'new_segment',action:'create',fields:{name:tag+' VRF',kind:'vrf'},geometry},
  {id:nic,kind:'new_nic',action:'create',fields:{name:tag+' eth0',item_id:component,vrf_id:segment}}
 ]}})
 expect(seeded.status(),await seeded.text()).toBe(200)
 const snapshot=async()=>await (await request.get(uri)).json()
 const before=await snapshot()
 const readGeometry=async()=> (await snapshot()).existing_changes.find((x:{id:string})=>x.id===segment).geometry
 const assertFacts=async()=>{
  const after=await snapshot()
  expect(after.proposed_vms).toEqual(before.proposed_vms)
  expect(after.proposed_flows).toEqual(before.proposed_flows)
  expect(after.existing_changes.find((x:{id:string})=>x.id===nic)).toEqual(before.existing_changes.find((x:{id:string})=>x.id===nic))
  expect(after.existing_changes.find((x:{id:string})=>x.id===segment).after).toEqual(before.existing_changes.find((x:{id:string})=>x.id===segment).after)
  for(const path of ['/networks','/network-interfaces','/infra','/flows']){
   const records=await (await request.get(api+path)).json() as {name:string}[]
   expect(records.filter(x=>x.name.startsWith(tag))).toEqual([])
  }
 }
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
 const open=async()=>{
  await page.goto('/decisions');await page.getByRole('button',{name:tag,exact:true}).click()
  await inspector.getByRole('button',{name:tag+' VRF',exact:true}).click()
 }
 await open()
 const frame=page.locator('.react-flow__node[data-id="network:proposal:'+segment+'"]')
 const section=inspector.getByRole('region',{name:'Проектный сетевой сегмент'})
 await expect(frame).toBeVisible()
 await expect(frame.locator('.react-flow__handle')).toHaveCount(0)
 await expect(frame).toHaveCSS('width','680px')
 await expect(section).toContainText(tag+' VM · '+tag+' eth0')
 await expect(section).not.toContainText(tag+' peer ·')
 await expect(page.locator('.react-flow__edge[data-id="'+flow+'"]')).toHaveCount(1)
 await section.getByRole('spinbutton',{name:'Рамка: X'}).fill('140')
 await section.getByRole('spinbutton',{name:'Рамка: Ширина'}).fill('800')
 await section.getByRole('button',{name:'Сохранить расположение'}).click()
 await expect.poll(readGeometry).toEqual({...geometry,x:140,width:800})
 await expect(frame).toHaveCSS('width','800px')
 await expect(frame.locator('.react-flow__handle')).toHaveCount(0)
 await assertFacts()
 await page.getByRole('button',{name:'Отменить изменение черновика'}).click()
 await expect.poll(readGeometry).toEqual(geometry)
 await page.getByRole('button',{name:'Повторить изменение черновика'}).click()
 await expect.poll(readGeometry).toEqual({...geometry,x:140,width:800})
 if(width===1440){
  // The frame interior must not intercept a component card or its ports.
  const peer=page.locator('.react-flow__node[data-id="'+other+'"]')
  await peer.click()
  await expect(inspector.getByRole('region',{name:'Паспорт выбранной ВМ'})).toBeVisible()
  await expect(inspector.getByRole('textbox',{name:'Имя проектируемой ВМ'})).toHaveValue(tag+' peer')
  // Drag the header, not a component, and require a persisted model change.
  const header=frame.locator('.decisionNetworkHeader > span').first()
  await expect(header).toBeVisible()
  const b=await header.boundingBox();expect(b).not.toBeNull()
  const start={x:b!.x+b!.width/2,y:b!.y+b!.height/2}
  expect(await page.evaluate(p=>Boolean(document.elementFromPoint(p.x,p.y)?.closest('.decisionNetworkHeader')),start)).toBe(true)
  await page.mouse.move(start.x,start.y);await page.mouse.down()
  await page.mouse.move(start.x+35,start.y+22,{steps:10});await page.mouse.up()
  await expect.poll(async()=> (await readGeometry())?.x).toBeGreaterThan(145)
  await assertFacts()
  await page.getByRole('button',{name:'Отменить изменение черновика'}).click()
  await expect.poll(readGeometry).toEqual({...geometry,x:140,width:800})
 }
 await open()
 await expect(section.getByRole('spinbutton',{name:'Рамка: X'})).toHaveValue('140')
 await expect(section.getByRole('spinbutton',{name:'Рамка: Ширина'})).toHaveValue('800')
 await section.getByRole('button',{name:'Авторазмещение'}).click()
 await expect.poll(readGeometry).toBeUndefined()
 await expect(frame).toHaveCSS('width','320px')
 await assertFacts()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})

test('AH-05-02: create a frame from the toolbar without components; edit passport preserves geometry',async({page,request})=>{
 const tag='QA-FRAME-EMPTY-'+crypto.randomUUID().slice(0,8)
 const create=async(path:string,data:object)=>{
  const response=await request.post(api+path,{data});expect(response.status(),await response.text()).toBe(201)
  return response.json() as Promise<{id:string}>
 }
 const anchor=await create('/objects',{kind:'system',name:tag+' IS'})
 const decision=await create('/technical-decisions',{title:tag,system_id:anchor.id})
 const uri=api+'/technical-decisions/'+decision.id
 const snapshot=async()=>await (await request.get(uri)).json()
 await page.setViewportSize({width:1440,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/decisions');await page.getByRole('button',{name:tag,exact:true}).click()
 const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
 await inspector.getByRole('button',{name:'Открыть схему'}).click()
 await page.getByRole('button',{name:'＋ Сеть'}).click()
 const planner=inspector.getByRole('region',{name:'Изменения действующей архитектуры'})
 await expect(planner.getByRole('combobox',{name:'Тип изменяемого объекта'})).toHaveValue('new_segment')
 await planner.getByRole('textbox',{name:'Новое значение: Название'}).fill(tag+' VLAN')
 await planner.getByRole('combobox',{name:'Новое значение: Тип'}).selectOption('vlan')
 await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
 await expect.poll(async()=> (await snapshot()).existing_changes.length).toBe(1)
 const id=(await snapshot()).existing_changes[0].id
 const frame=page.locator('.react-flow__node[data-id="network:proposal:'+id+'"]')
 await expect(frame).toBeVisible()
 await planner.getByRole('button',{name:'На схеме'}).click()
 const section=inspector.getByRole('region',{name:'Проектный сетевой сегмент'})
 await expect(section).toContainText('Пока не заданы.')
 await section.getByRole('spinbutton',{name:'Рамка: Высота'}).fill('350')
 await section.getByRole('button',{name:'Сохранить расположение'}).click()
 await expect.poll(async()=> (await snapshot()).existing_changes[0].geometry?.height).toBe(350)
 await inspector.getByRole('button',{name:tag+' VLAN',exact:true}).click()
 await section.getByRole('button',{name:'План сегмента'}).click()
 await planner.getByRole('textbox',{name:'Новое значение: Описание'}).fill('Logical description')
 await planner.getByRole('button',{name:'Сохранить в черновик'}).click()
 await expect.poll(async()=> (await snapshot()).existing_changes[0].after.description).toBe('Logical description')
 const latest=(await snapshot()).existing_changes[0]
 expect(latest.geometry.height).toBe(350)
 expect(latest.fields.geometry).toBeUndefined()
 expect(latest.after.geometry).toBeUndefined()
 const download=page.waitForEvent('download')
 await inspector.getByRole('button',{name:'Скачать техническое решение (.md)'}).click()
 const md=await (await import('node:fs/promises')).readFile((await (await download).path())!,'utf8')
 expect(md).toContain('Logical description');expect(md).not.toContain('geometry')
 const nets=await (await request.get(api+'/networks')).json() as {name:string}[]
 expect(nets.filter(n=>n.name.startsWith(tag))).toEqual([])
})
