import {expect,test,type Locator} from '@playwright/test'

const api='http://127.0.0.1:8001'
const readPosition=(node:Locator)=>node.evaluate((el:HTMLElement)=>{
 const {e:x,f:y}=new DOMMatrix(el.style.transform)
 return {x,y}
})

for(const [width,chains] of [[1440,false],[1440,true],[390,true]] as const){
 test('AH-QA-16: editing preserves focused dependencies at '+width+'px, chains='+chains,async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const create=async(path:string,data:Record<string,unknown>)=>{
   const result=await page.request.post(api+path,{data})
   expect(result.status(),await result.text()).toBe(201)
   return (await result.json()).id as string
  }
  const read=async(path:string)=>{
   const result=await page.request.get(api+path)
   expect(result.ok(),await result.text()).toBeTruthy()
   return result.json()
  }
  const suffix=crypto.randomUUID()
  const system=(name:string)=>create('/api/objects',{kind:'system',name:'QA-WORK '+name+' '+suffix})
  const focus=await system('Фокус'),source=await system('Поставщик')
  const distant=await system('Источник'),consumer=await system('Потребитель')
  const relation=(from:string,to:string)=>create('/api/relations',{source_id:from,target_id:to,kind:'depends_on'})
  const upstream=await relation(focus,source),chain=await relation(source,distant),downstream=await relation(consumer,focus)
  const getRelations=async()=>(await read('/api/relations') as {id:string}[])
   .filter(row=>[upstream,chain,downstream].includes(row.id)).sort((a,b)=>a.id.localeCompare(b.id))
  const originalRelations=await getRelations()
  const positions={[focus]:{x:0,y:0},[source]:{x:320,y:0},[distant]:{x:0,y:165},[consumer]:{x:650,y:460}}
  const main=await create('/api/diagrams',{name:'QA-WORK A '+suffix,positions})
  const secondary=await create('/api/diagrams',{name:'QA-WORK B '+suffix,positions:{[focus]:{x:15,y:20}}})
  const getDiagram=async(id:string)=>(await read('/api/diagrams') as {id:string;positions:typeof positions}[]).find(row=>row.id===id)
  const secondaryBefore=await getDiagram(secondary)
  const writes:string[]=[]
  page.on('request',request=>{
   const path=new URL(request.url()).pathname
   if(path.startsWith('/api/')&&request.method()!=='GET')writes.push(request.method()+' '+path)
  })
  await page.goto('/flows?map=logical&system='+focus+'&dependency=upstream')
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  const diagram=map.getByLabel('Схема',{exact:true})
  const chainToggle=map.getByRole('checkbox',{name:'Включить цепочки зависимостей'})
  const node=(id:string)=>map.locator('.react-flow__node[data-id="'+id+'"]')
  const ids=(selector:string)=>map.locator(selector).evaluateAll(elements=>elements.map(el=>el.getAttribute('data-id')).sort())
  const expectedNodes=[focus,source,...(chains?[distant]:[])].sort()
  const expectedEdges=[upstream,...(chains?[chain]:[])].sort()
  const checkScope=async()=>{
   await expect.poll(()=>ids('.react-flow__node')).toEqual(expectedNodes)
   await expect.poll(()=>ids('.react-flow__edge')).toEqual(expectedEdges)
  }
  await diagram.selectOption(main)
  await map.getByLabel('Ручная раскладка').check()
  if(chains)await chainToggle.check()
  await checkScope()
  const activeDirection=map.getByRole('button',{name:'От чего зависит',exact:true})
  await map.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  await checkScope()
  await expect(activeDirection).toHaveAttribute('aria-pressed','true')
  await expect(activeDirection).toBeDisabled()
  await expect(chainToggle).toBeDisabled()
  const moved=node(chains?distant:source)
  await expect.poll(()=>readPosition(moved)).toEqual(positions[chains?distant:source])
  const box=await moved.boundingBox()
  if(!box)throw new Error('Выбранная карточка не отображается')
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.down()
  await page.mouse.move(box.x+box.width/2+22,box.y+box.height/2+18,{steps:9})
  await page.mouse.up()
  const movedPosition=await readPosition(moved)
  expect(movedPosition.x).toBeGreaterThan(positions[chains?distant:source].x+10)
  await map.getByRole('button',{name:'Сохранить изменения',exact:true}).click()
  await expect(map.getByRole('button',{name:'Сохранить изменения',exact:true})).toHaveCount(0)
  await map.getByRole('button',{name:'Завершить редактирование',exact:true}).click()
  await checkScope()
  await page.reload()
  await expect(diagram).toHaveValue(main)
  await expect(activeDirection).toHaveAttribute('aria-pressed','true')
  if(chains)await chainToggle.check()
  await checkScope()
  await expect.poll(()=>readPosition(moved)).toEqual(movedPosition)
  const saved=(await getDiagram(main))!.positions
  const movedId=chains?distant:source
  for(const id of Object.keys(positions))if(id!==movedId)expect(saved[id]).toEqual(positions[id])
  expect(saved[movedId].x).toBeCloseTo(movedPosition.x,2)
  expect(saved[movedId].y).toBeCloseTo(movedPosition.y,2)
  expect(await getDiagram(secondary)).toEqual(secondaryBefore)
  expect(await getRelations()).toEqual(originalRelations)
  expect(writes).toEqual(['PUT /api/diagrams/'+main])
 })
}
