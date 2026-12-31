import {test,expect} from '@playwright/test'

test('AH-QA-19: resize handles stay disabled until a queued initial camera fit settles',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001/api',suffix=String(Date.now())
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json()).id as string
  }
  const system=await create('/objects',{kind:'system',name:'QA-WORK-CAMERA-'+suffix})
  const vm=await create('/infra',{system_id:system,kind:'vm',name:'QA-WORK-CAMERA-VM-'+suffix})
  const vrf=await create('/networks',{kind:'vrf',name:'QA-WORK-CAMERA-VRF-'+suffix})
  await create('/network-interfaces',{item_id:vm,name:'eth0',vrf_id:vrf})
  const seed=await page.request.put(api+'/board/layout/'+system,{data:{positions:{['network:'+vrf]:{x:30,y:30,width:600,height:420},[vm]:{x:80,y:95}}}})
  expect(seed.status(),await seed.text()).toBe(200)
  let release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/board/layout/'+system,async route=>{
    if(route.request().method()==='GET')await held
    await route.continue()
  })
  await page.goto('/components?system='+system)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
  await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
  const board=page.getByRole('region',{name:'Редактор архитектурной схемы'})
  const frame=board.locator('.react-flow__node[data-id="network:'+vrf+'"]')
  const handles=frame.locator('.react-flow__resize-control.handle')
  const model=()=>frame.evaluate(el=>parseFloat((el as HTMLElement).style.width))
  await expect(board).toHaveAttribute('aria-busy','true')
  await expect(frame).toBeVisible()
  await expect.poll(model).toBe(540)
  await expect(handles).toHaveCount(0)
  // Hold real animation-frame callbacks after the editor has measured its
  // temporary layout. The data response can still render the saved width,
  // but no scheduled viewport fit can finish until we release the callbacks.
  await page.evaluate(()=>{
    const originalRequest=window.requestAnimationFrame.bind(window)
    const originalCancel=window.cancelAnimationFrame.bind(window)
    const queued=new Map<number,FrameRequestCallback>();let next=-1
    window.requestAnimationFrame=callback=>{const id=next--;queued.set(id,callback);return id}
    window.cancelAnimationFrame=id=>{if(id<0)queued.delete(id);else originalCancel(id)}
    Object.assign(window,{__qaReleaseCameraFrames:()=>{
      window.requestAnimationFrame=originalRequest;window.cancelAnimationFrame=originalCancel
      for(const callback of queued.values())originalRequest(callback)
      queued.clear()
    }})
  })
  try{
    release()
    await expect.poll(model).toBe(600)
    // The old implementation turns busy off and exposes the resizer as soon
    // as the GET completes, while the camera is still awaiting its fit.
    await expect(board).toHaveAttribute('aria-busy','true',{timeout:1500})
    await expect(handles).toHaveCount(0)
  }finally{
    await page.evaluate(()=>{
      const target=window as Window&{__qaReleaseCameraFrames?:()=>void}
      target.__qaReleaseCameraFrames?.();delete target.__qaReleaseCameraFrames
    })
  }
  await expect(board).toHaveAttribute('aria-busy','false')
  await expect(handles.last()).toBeVisible()
  const initial=await model()
  const handle=(await handles.last().boundingBox())!
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2)
  await page.mouse.down()
  await page.mouse.move(handle.x+handle.width/2+90,handle.y+handle.height/2+35,{steps:10})
  await page.mouse.up()
  await expect.poll(model).toBeGreaterThan(initial+20)
  expect((await (await page.request.get(api+'/board/layout/'+system)).json()).positions['network:'+vrf].width).toBe(600)
})
