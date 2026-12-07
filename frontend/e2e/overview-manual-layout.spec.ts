import {expect,test,type Locator} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

const position=(node:Locator)=>node.evaluate((el:HTMLElement)=>{
  const {e:x,f:y}=new DOMMatrix(el.style.transform)
  return {x,y}
})

const cases=[[1440,true],[768,true],[390,true],[360,true],[1440,false],[360,false]] as const
for(const [width,startManual] of cases)test('AH-QA-16: same map after reload at '+width+'px from '+(startManual?'manual':'auto'),async({page})=>{
  const systems=['Инициатор','Получатель'].map((name,i)=>({id:'qa-layout-'+i,name:'QA-WORK '+name,kind:'system',status:'active',attributes:{}}))
  const [first,second]=systems.map(s=>s.id)
  const diagrams=[
    {id:'main-layout',name:'Основная карта',positions:{[first]:{x:22,y:18},[second]:{x:380,y:120}}},
    {id:'target-layout',name:'Карта для приёмки',positions:{[first]:{x:40,y:20},[second]:{x:410,y:180}}},
  ]
  const writes:{name:string;positions:Record<string,{x:number;y:number}>}[]=[]
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const data:Record<string,unknown>={
    '/api/objects':systems, '/api/diagrams':diagrams,
    '/api/auth/mode':{open_access:false}, '/api/auth/me':{role:'admin',auth_kind:'development'},
    '/api/relations':[{id:'qa-relation',source_id:first,target_id:second,kind:'integrates_with'}],
    '/api/infra':[], '/api/flows':[],
    '/api/business/categories':[], '/api/business/processes':[], '/api/business/system-links':[],
  }
  await page.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname
    if(request.method()==='PUT'&&path==='/api/diagrams/target-layout'){
      const payload=request.postDataJSON()
      writes.push(payload)
      diagrams[1].positions=payload.positions
      return route.fulfill({json:diagrams[1]})
    }
    expect(request.method()).toBe('GET')
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  await page.goto('/?map=logical')
  const diagram=page.getByLabel('Схема',{exact:true})
  await expect(diagram).toHaveValue('main-layout')
  await diagram.selectOption('target-layout')
  const manual=page.getByLabel('Ручная раскладка')
  if(startManual)await manual.check()
  const graph=page.locator('.homeMapGraph')
  const card=(id:string)=>graph.locator('.react-flow__node[data-id="'+id+'"]')
  const moved=card(first),sibling=card(second)
  const initial=startManual?diagrams[1].positions[first]:await position(moved)
  const unchanged=startManual?diagrams[1].positions[second]:await position(sibling)
  await expect.poll(()=>position(moved)).toEqual(initial)
  await expect.poll(()=>position(sibling)).toEqual(unchanged)
  await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  await expect.poll(()=>position(moved)).toEqual(initial)
  const box=await moved.boundingBox()
  if(!box)throw new Error('Карточка для перетаскивания не видна')
  const x=box.x+box.width/2,y=box.y+box.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+75,y+45,{steps:10})
  await page.mouse.up()
  const afterDrag=await position(moved)
  expect(afterDrag.x).toBeGreaterThan(initial.x+30)
  expect(afterDrag.y).toBeGreaterThan(initial.y+15)
  await expect.poll(()=>position(sibling)).toEqual(unchanged)
  await page.getByRole('button',{name:'Сохранить изменения',exact:true}).click()
  await expect.poll(()=>writes.length).toBe(1)
  const saved=writes[0]
  expect(saved.name).toBe('Карта для приёмки')
  expect(Object.keys(saved.positions).sort()).toEqual([first,second].sort())
  expect(saved.positions[second]).toEqual(unchanged)
  // Chromium serializes CSS transforms at limited decimal precision at reduced zoom.
  expect(saved.positions[first].x).toBeCloseTo(afterDrag.x,2)
  expect(saved.positions[first].y).toBeCloseTo(afterDrag.y,2)
  await expect(page.getByRole('button',{name:'Сохранить изменения',exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Завершить редактирование',exact:true}).click()
  await expect.poll(()=>position(moved)).toEqual(afterDrag)
  await page.reload()
  await expect(diagram).toHaveValue('target-layout')
  await expect(manual).toBeChecked()
  await expect.poll(()=>position(moved)).toEqual(afterDrag)
  await expect.poll(()=>position(sibling)).toEqual(unchanged)

  await page.getByRole('button',{name:'Потоки данных',exact:true}).click()
  await expect.poll(()=>position(moved)).toEqual({x:0,y:0})
  await page.getByRole('button',{name:'Логические связи',exact:true}).click()
  await expect(diagram).toHaveValue('target-layout')
  await expect.poll(()=>position(moved)).toEqual(afterDrag)

  await manual.uncheck()
  await page.reload()
  await expect(diagram).toHaveValue('target-layout')
  await expect(manual).not.toBeChecked()
  await expect.poll(()=>position(moved)).toEqual({x:0,y:0})
  await manual.check()
  await expect.poll(()=>position(moved)).toEqual(afterDrag)
  expect(writes).toHaveLength(1)
  expect(diagrams[0].positions[first]).toEqual({x:22,y:18})
})
