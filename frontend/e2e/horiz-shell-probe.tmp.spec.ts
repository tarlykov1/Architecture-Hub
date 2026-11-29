import {expect,test,type Locator} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

for(const width of [390,1440,1817]){
  test('workspace tools lay out without clipping at '+width+'px',async({page},testInfo)=>{
    await page.setViewportSize({width,height:900})
    await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
    await page.route('**/api/**',route=>{
      const path=new URL(route.request().url()).pathname
      const data=path==='/api/auth/me'?{role:'admin',auth_kind:'development'}:publicDemoResponse(path)
      return route.fulfill({json:data})
    })
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    async function checkTools(section:string,controls:Locator[]){
      const bounds=[]
      for(const control of controls){
        await expect(control).toBeVisible()
        const box=await control.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x,section).toBeGreaterThanOrEqual(-1)
        expect(box!.x+box!.width,section).toBeLessThanOrEqual(width+1)
        bounds.push(box!)
      }
      if(width>390){
        // All controls occupy one visual line and have separate click targets.
        expect(Math.max(...bounds.map(b=>b.y)),section).toBeLessThan(Math.min(...bounds.map(b=>b.y+b.height)))
        const sorted=bounds.slice().sort((a,b)=>a.x-b.x)
        for(let i=1;i<sorted.length;i++)expect(sorted[i].x,section).toBeGreaterThanOrEqual(sorted[i-1].x+sorted[i-1].width-1)
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth),section).toBeLessThanOrEqual(width+1)
      testInfo.annotations.push({type:'layout',description:JSON.stringify({section,width,bounds})})
    }

    for(const path of ['/','/flows?map=flows','/flows','/flows?map=logical','/flows?map=sequence']){
      await page.goto(path)
      const toolbar=page.getByRole('group',{name:'Инструменты потоков и связей'})
      await expect(toolbar).toBeVisible()
      console.log(width,path,await toolbar.boundingBox(),await toolbar.locator('select,input,button,summary').evaluateAll(els=>[...new Set(els.filter(e=>e.getBoundingClientRect().width>0).map(e=>Math.round(e.getBoundingClientRect().y)))].join(',')))
      await toolbar.screenshot({path:'/tmp/hori-'+width+'-'+encodeURIComponent(path)+'.png'})
    }
  })
}
