import {expect,test} from '@playwright/test'
const api='http://127.0.0.1:8001/api'
for(const width of [1440,390])test('AH-VIEW-007 exact directed and anchored component flow bundles '+width,async({page,request})=>{
 const tag='QA-BUNDLE-'+crypto.randomUUID().slice(0,8)
 const create=async(path:string,data:object)=>{
  const response=await request.post(api+path,{data});expect(response.status(),await response.text()).toBe(201)
  return response.json() as Promise<{id:string;name:string}>
 }
 const system=await create('/objects',{kind:'system',name:tag})
 const source=await create('/infra',{kind:'vm',name:tag+' source',system_id:system.id})
 const target=await create('/infra',{kind:'vm',name:tag+' target',system_id:system.id})
 // Same names are deliberately legitimate: selection must use canonical IDs.
 const createFlow=(source_id:string,target_id:string,name:string,port:string)=>create('/flows',{name,source_id,target_id,protocol:'HTTPS',port})
 const first=await createFlow(source.id,target.id,tag+' twin','443')
 const second=await createFlow(source.id,target.id,tag+' twin','8443')
 const otherAnchor=await createFlow(source.id,target.id,tag+' other anchor','9443')
 const reverse=await createFlow(target.id,source.id,tag+' reverse','444')
 const shared={source_handle:'out-right-1',target_handle:'in-left-1'}
 const separate={source_handle:'out-bottom-1',target_handle:'in-bottom-1'}
 const back={source_handle:'out-left-2',target_handle:'in-right-2'}
 const layout=await request.put(api+'/board/layout/'+system.id,{data:{positions:{[source.id]:{x:60,y:70},[target.id]:{x:480,y:70}},
  flow_anchors:{[first.id]:shared,[second.id]:shared,[otherAnchor.id]:separate,[reverse.id]:back}}})
 expect(layout.ok(),await layout.text()).toBeTruthy()
 const read=async()=>((await (await request.get(api+'/flows')).json()) as {id:string}[]).filter(f=>[first.id,second.id,otherAnchor.id,reverse.id].includes(f.id))
 const before=await read()
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 // Deliberately defer only the viewer's node ResizeObserver callbacks on
 // first mount. The application must recover the actual handle geometry
 // rather than leave all arrows absent until an unrelated browser resize.
 await page.addInitScript(()=>{
  const Native=window.ResizeObserver
  let paused=true
  const pending:Array<()=>void>=[]
  Object.defineProperty(window,'__releaseBundleNodeResize',{value:()=>{paused=false;pending.splice(0).forEach(run=>run())}})
  window.ResizeObserver=class extends Native{
   constructor(callback:ResizeObserverCallback){
    super((entries,observer)=>{
     const nodes=entries.filter(entry=>entry.target.matches('.miniArchitecture .react-flow__node'))
     const others=entries.filter(entry=>!nodes.includes(entry))
     if(others.length)callback(others,observer)
     if(nodes.length){
      if(paused)pending.push(()=>callback(nodes.filter(entry=>entry.target.isConnected),observer))
      else callback(nodes,observer)
     }
    })
   }
  }
 })
 const url='/components?system='+system.id+'&view=diagram'
 await page.goto(url)
 const graph=page.locator('[data-active-graph="infrastructure"]')
 try{await expect(graph.locator('.react-flow__edge')).toHaveCount(3)}
 finally{await page.evaluate(()=>(window as unknown as {__releaseBundleNodeResize:()=>void}).__releaseBundleNodeResize())}
 const edge=(from:string,to:string,pair:{source_handle:string;target_handle:string})=>graph.locator('button[data-edge-id="flow-pair:'+ [from,to,pair.source_handle,pair.target_handle].join('|')+'"]')
 const bundle=page.getByRole('region',{name:'Потоки выбранной стрелки'})
 const sharedButton=edge(source.id,target.id,shared)
 await expect(sharedButton).toHaveText('2 потока')
 await sharedButton.click()
 await expect(bundle).toBeVisible()
 await expect(bundle).toContainText(source.name+' → '+target.name)
 await expect(bundle.getByRole('listitem')).toHaveCount(2)
 await expect(bundle).toContainText(first.id)
 await expect(bundle).toContainText(second.id)
 await expect(bundle).not.toContainText(reverse.id)
 await expect(bundle).not.toContainText(otherAnchor.id)
 await expect(bundle.getByRole('button',{name:'Закрыть список потоков'})).toBeFocused()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
 await page.keyboard.press('Escape')
 await expect(bundle).toHaveCount(0)
 await expect(sharedButton).toBeFocused()
 await sharedButton.focus()
 await page.keyboard.press('Enter')
 await expect(bundle).toBeVisible()
 const filter=page.getByRole('textbox',{name:'Фильтр по названию'})
 await filter.fill(source.name)
 await expect(bundle).toHaveCount(0)
 await expect(graph.locator('.react-flow__edge')).toHaveCount(0)
 await filter.fill('')
 await expect(graph.locator('.react-flow__edge')).toHaveCount(3)
 await expect(bundle).toHaveCount(0)
 await edge(source.id,target.id,separate).focus()
 await page.keyboard.press('Enter')
 await expect(bundle.getByRole('listitem')).toHaveCount(1)
 await expect(bundle).toContainText(otherAnchor.id)
 await expect(bundle).not.toContainText(first.id)
 await bundle.getByRole('button',{name:'Закрыть список потоков'}).click()
 await edge(target.id,source.id,back).focus()
 await page.keyboard.press('Enter')
 await expect(bundle.getByRole('listitem')).toHaveCount(1)
 await expect(bundle).toContainText(target.name+' → '+source.name)
 await expect(bundle).toContainText(reverse.id)
 await expect(bundle).not.toContainText(first.id)
 // A second keyboard target may be focused before the next animation frame.
 // Close and move focus in the same browser task, then deliver pending frames.
 // The previous bundle must not steal focus back from the new arrow.
 await page.evaluate(async edgeId=>{
  const close=document.querySelector<HTMLButtonElement>('.componentFlowBundle button[aria-label="Закрыть список потоков"]')!
  const next=Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-edge-id]')).find(el=>el.dataset.edgeId===edgeId)!
  close.click()
  next.focus()
  await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
 },'flow-pair:'+ [source.id,target.id,shared.source_handle,shared.target_handle].join('|'))
 await expect(bundle).toHaveCount(0)
 await expect(sharedButton).toBeFocused()
 await page.keyboard.press('Enter')
 const exact=bundle.getByRole('link',{name:'Открыть поток '+second.name+' · '+second.id,exact:true})
 await expect(exact).toHaveAttribute('href','/flows?system='+system.id+'&card='+second.id)
 await exact.click()
 await expect(page).toHaveURL(new RegExp('/flows\\?system='+system.id+'&card='+second.id+'$'))
 await expect(page.getByRole('region',{name:'Реестр технических потоков'})).toBeVisible()
 await page.reload()
 await expect(page).toHaveURL(new RegExp('/flows\\?system='+system.id+'&card='+second.id+'$'))
 const registry=page.getByRole('region',{name:'Реестр технических потоков'})
 await expect(registry.getByRole('link',{name:'На карте'})).toHaveAttribute('href','/flows?system='+system.id+'&flow='+second.id)
 await expect(bundle).toHaveCount(0)
 expect(await read()).toEqual(before)
})
