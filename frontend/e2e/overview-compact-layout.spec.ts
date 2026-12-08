import {expect, test, type Page} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

async function expectCompact(page: Page, count: number, columns: number) {
  const canvas = page.locator('.homeMapGraph .react-flow')
  await expect(canvas.locator('.react-flow__node')).toHaveCount(count)
  await expect.poll(() => canvas.evaluate((element, columns) => {
    const pane = element.getBoundingClientRect()
    const nodes = Array.from(element.querySelectorAll<HTMLElement>('.react-flow__node'))
    const boxes = nodes.map(node => node.getBoundingClientRect())
    const left = Math.min(...boxes.map(box => box.left))
    const top = Math.min(...boxes.map(box => box.top))
    const right = Math.max(...boxes.map(box => box.right))
    const bottom = Math.max(...boxes.map(box => box.bottom))
    const valid = left >= pane.left && right <= pane.right && top >= pane.top && bottom <= pane.bottom &&
      Math.abs((left + right - pane.left - pane.right) / 2) < 3 &&
      Math.abs((top + bottom - pane.top - pane.bottom) / 2) < 3 &&
      nodes.every((node,index) => {
        const matrix = new DOMMatrix(node.style.transform)
        return matrix.e === index % columns * 340 && matrix.f === Math.floor(index / columns) * 190 &&
          boxes[index].width <= node.offsetWidth + 1 &&
          boxes.slice(index+1).every(other => other.left >= boxes[index].right || other.right <= boxes[index].left ||
            other.top >= boxes[index].bottom || other.bottom <= boxes[index].top)
      })
    return valid ? "ok" : JSON.stringify({left,right,top,bottom,pane:pane.toJSON(),nodes:nodes.map(n=>[n.dataset.id,n.style.transform])})
  },columns)).toBe("ok")
}

test('overview and logical maps fit the compact visible grid', async ({page}) => {
  const systems = Array.from({length:12}, (_,i) => ({
    id:'system-'+i, name:'QA-WORK-System '+i, kind:'system', status:'active', attributes:{}
  }))
  await page.addInitScript(() => sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const data:Record<string,unknown> = {
    '/api/objects':systems,
    '/api/auth/mode':{open_access:false},
    '/api/auth/me':{role:'admin',auth_kind:'development'},
    '/api/diagrams':[{id:'saved',name:'Saved',positions:Object.fromEntries(systems.map(s=>[s.id,{x:10,y:10}]))}],
    '/api/business/categories':[{id:'area',name:'QA-WORK-Area'}],
    '/api/business/processes':[{id:'bp',name:'QA-WORK-Process',category_id:'area'},{id:'other',name:'Other'}],
    '/api/business/system-links':systems.slice(0,5).map(s=>({process_id:'bp',system_id:s.id})).concat([systems[0],systems[6]].map(s=>({process_id:'other',system_id:s.id})))
  }
  await page.route('**/api/**',route=>{
    const path = new URL(route.request().url()).pathname
    return route.fulfill({json:data[path] ?? publicDemoResponse(path)})
  })
  await page.setViewportSize({width:1920,height:1080})
  await page.goto('/')
  await expectCompact(page,12,4)
  const reset=page.getByRole('button',{name:'Сбросить фильтры'})
  const search=page.getByLabel('Поиск на карте')
  await expect(reset).toBeDisabled()
  await search.fill('QA-WORK-System 11')
  await expect(reset).toBeEnabled()
  await reset.click()
  await expect(search).toHaveValue('')
  await expect(reset).toBeDisabled()
  await page.getByRole('button',{name:'QA-WORK-Area',exact:true}).click()
  await expectCompact(page,12,4)
  const outside = page.locator('[data-id="business:system-0|system-6"]')
  await expect(outside).toHaveCount(0)
  await page.getByLabel('Только участники').check()
  await expectCompact(page,5,3)
  await page.setViewportSize({width:390,height:844})
  const fitAll=page.locator('.react-flow__controls-fitview')
  const mobileScale=()=>page.locator('.homeMapGraph .react-flow__viewport').evaluate(node=>new DOMMatrix(getComputedStyle(node).transform).a)
  await expect.poll(mobileScale).toBeGreaterThanOrEqual(0.8)
  await fitAll.click()
  await expectCompact(page,5,2)
  await page.getByLabel('Только участники').uncheck()
  await expect.poll(mobileScale).toBeGreaterThanOrEqual(0.8)
  await fitAll.click()
  await expectCompact(page,12,2)
  await page.getByRole('button',{name:'QA-WORK-Area',exact:true}).click()
  await expectCompact(page,12,2)
  await expect(outside).toHaveCount(1)
  await page.setViewportSize({width:1920,height:1080})
  await page.goto('/?map=logical')
  await expectCompact(page,12,4)
  await page.getByLabel('Ручная раскладка').check()
  await expect(page.locator('.react-flow__node').first()).toHaveCSS('transform','matrix(1, 0, 0, 1, 10, 10)')
  await page.getByLabel('Ручная раскладка').uncheck()
  await page.setViewportSize({width:390,height:844})
  await expect.poll(mobileScale).toBeGreaterThanOrEqual(0.8)
  await fitAll.click()
  await expectCompact(page,12,2)
  await page.getByRole('button',{name:'Потоки данных',exact:true}).click()
  await expect.poll(mobileScale).toBeGreaterThanOrEqual(0.8)
  await fitAll.click()
  await expectCompact(page,12,2)
  await page.getByLabel('Поиск на карте').fill('QA-WORK-System 11')
  await expectCompact(page,1,1)
})

// AH-QA-06: browser checks from a new document, with no prior Fit or search.
for(const width of [1440,768,390,360])for(const count of [1,2,12,40]){
  test('overview cold start: '+count+' systems at '+width+'px',async({page})=>{
    const systems=Array.from({length:count},(_,i)=>({
      id:'cold-system-'+i,name:'QA-WORK-Система '+String(i+1).padStart(2,'0'),kind:'system',status:'active',attributes:{}
    }))
    await page.setViewportSize({width,height:900})
    await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
    const data:Record<string,unknown>={
      '/api/objects':systems,
      '/api/auth/mode':{open_access:false},
      '/api/auth/me':{role:'admin',auth_kind:'development'},
      '/api/relations':[], '/api/infra':[], '/api/flows':[], '/api/diagrams':[],
      '/api/business/categories':[], '/api/business/processes':[], '/api/business/system-links':[]
    }
    await page.route('**/api/**',route=>route.fulfill({json:data[new URL(route.request().url()).pathname]??publicDemoResponse(new URL(route.request().url()).pathname)}))
    await page.goto('/')
    const graph=page.locator('.homeMapGraph .react-flow')
    const nodes=graph.locator('.react-flow__node')
    await expect(nodes).toHaveCount(count)
    const state=()=>graph.evaluate(element=>{
      const canvas=element.getBoundingClientRect()
      const viewport=element.querySelector('.react-flow__viewport')!
      const scale=new DOMMatrix(getComputedStyle(viewport).transform).a
      const cards=Array.from(element.querySelectorAll<HTMLElement>('.react-flow__node')).map(node=>{
        const r=node.getBoundingClientRect(), m=new DOMMatrix(node.style.transform)
        return {id:node.dataset.id!,x:m.e,y:m.f,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}
      })
      const xs=cards.flatMap(card=>[card.left,card.right]),ys=cards.flatMap(card=>[card.top,card.bottom])
      const offsets=(left:number,right:number,top:number,bottom:number)=>
        Math.max(Math.abs((left+right-canvas.left-canvas.right)/2),Math.abs((top+bottom-canvas.top-canvas.bottom)/2))
      const inside=(left:number,right:number,top:number,bottom:number)=>
        left>=canvas.left-1&&right<=canvas.right+1&&top>=canvas.top-1&&bottom<=canvas.bottom+1
      const first=cards.find(card=>card.id==='cold-system-0')!
      return {
        scale,canvasWidth:canvas.width,
        allInside:inside(Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)),
        gridCenter:offsets(Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)),
        anchorCenter:offsets(first.left,first.right,first.top,first.bottom),
        anchorInside:inside(first.left,first.right,first.top,first.bottom),
        noOverlap:cards.every((a,i)=>a.width>0&&a.height>0&&cards.slice(i+1).every(b=>
          a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1)),
        positions:cards.map(({id,x,y})=>({id,x,y})).sort((a,b)=>a.id.localeCompare(b.id))
      }
    })
    const anchored=width<=700&&count>=12
    async function expectBalanced(focusOnAnchor:boolean){
      await expect.poll(async()=>{
        const {positions,...s}=await state()
        const centered=focusOnAnchor
          ?s.anchorInside&&s.anchorCenter<4&&s.scale>=0.8
          :s.allInside&&s.gridCenter<4&&s.scale>0
        return centered&&s.noOverlap?'ok':JSON.stringify(s)
      }).toBe('ok')
    }
    // Mobile startup deliberately keeps one readable card if Fit would be too small.
    await expectBalanced(anchored)
    const initial=await state()
    expect(initial.positions.map(x=>x.id)).toEqual(systems.map(x=>x.id).sort())
    if(width<=700){
      await graph.locator('.react-flow__controls-fitview').click()
      await expectBalanced(false)
      expect((await state()).positions).toEqual(initial.positions)
    }
  })
}

test('overview keeps manual zoom through late panel resize and still fits on request',async({page})=>{
  const systems=Array.from({length:12},(_,i)=>({id:'zoom-system-'+i,name:'QA Zoom '+i,kind:'system',status:'active',attributes:{}}))
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    return route.fulfill({json:path==='/api/objects'?systems:path==='/api/auth/mode'?{open_access:false}:path==='/api/auth/me'?{role:'admin',auth_kind:'development'}:publicDemoResponse(path)})
  })
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/')
  const canvas=page.locator('.homeMapGraph .react-flow')
  const scale=()=>canvas.locator('.react-flow__viewport').evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).a)
  await expectCompact(page,12,4)
  const fitted=await scale()
  await canvas.locator('.react-flow__controls-zoomin').click()
  await expect.poll(scale).toBeGreaterThan(fitted+0.01)
  const enlarged=await scale()
  await canvas.evaluate(el=>{
    const graph=el.parentElement!
    graph.style.height=(graph.clientHeight-100)+'px'
  })
  // AutoFit has a 300ms trailing pass. The user zoom must survive both passes.
  await page.waitForTimeout(500)
  expect(await scale()).toBeCloseTo(enlarged,4)
  await canvas.locator('.react-flow__controls-zoomout').click()
  await expect.poll(scale).toBeLessThan(enlarged-0.01)
  await canvas.locator('.react-flow__controls-fitview').click()
  await expectCompact(page,12,4)
})
