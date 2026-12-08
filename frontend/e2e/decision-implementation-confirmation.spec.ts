import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

for(const width of [1440,390])test('published decision explicitly records implementation at '+width+'px',async({page})=>{
  const id='qa-confirm-'+width,systemId='qa-system-'+width,title='QA-WORK-Подтверждение '+width
  const uri='/api/technical-decisions/'+id
  const receipt={audit_id:'qa-audit',confirmed_at:'2026-12-01T10:00:00Z',confirmed_by:'QA-WORK Архитектор'}
  const decision={
    id,title,system_id:systemId,status:'published',author:'user:qa',revision:4,
    updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],
    review_history:[],comments:[],proposed_vms:[],proposed_flows:[],base_changed:true,
    existing_changes:[{kind:'system',id:systemId,action:'update',fields:{description:'План'},
      before:{name:'Объект',description:''},after:{name:'Объект',description:'План'}}],
  }
  let recorded=false,drift=false
  const submissions:unknown[]=[]
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(req.method()==='POST'&&path===uri+'/implementation-confirmation'){
      submissions.push(req.postDataJSON())
      if(submissions.length===1)return route.fulfill({status:409,json:{detail:'QA-WORK stale check'}})
      recorded=true
      return route.fulfill({json:receipt})
    }
    if(path===uri+'/reconciliation'){
      return route.fulfill({json:{revision:4,implementation:{
        can_confirm:!recorded&&!drift,matches_now:!drift,receipt:recorded?receipt:null,
      },checks:[{kind:'system',id:systemId,name:'Объект',action:'update',result:drift?'differs':'matches',
        fields:[{key:'description',before:'',planned:'План',actual:drift?'Изменилось':'План'}]}]}})
    }
    const data:Record<string,unknown>={
      '/api/technical-decisions':[decision],
      [uri]:decision,
      '/api/objects':[{id:systemId,name:'QA-WORK-Система',kind:'system',status:'active',attributes:{}}],
      '/api/auth/mode':{open_access:false},
      '/api/auth/me':{id:'qa',role:'architect',auth_kind:'named_user',permissions:{decisions:'write'}},
    }
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  async function open(){
    await page.goto('/decisions')
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByRole('complementary',{name:'Карточка технического решения'})
      .getByRole('button',{name:'Изменения',exact:true}).click()
  }
  await open()
  const reconcile=page.getByRole('region',{name:'Сверка с реестром'})
  const read=reconcile.getByRole('button',{name:'Сверить с реестром',exact:true})
  const begin=reconcile.getByRole('button',{name:'Подтвердить внедрение',exact:true})
  const submit=reconcile.getByRole('button',{name:'Записать подтверждение',exact:true})
  await expect(begin).toHaveCount(0)
  await read.click()
  await begin.click()
  await reconcile.getByRole('button',{name:'Отмена',exact:true}).click()
  expect(submissions).toEqual([])
  await begin.click()
  await submit.click()
  await expect(reconcile.getByRole('alert')).toContainText('Сверьте данные ещё раз')
  await expect(begin).toHaveCount(0)
  await read.click()
  await begin.click()
  await submit.click()
  await expect(reconcile.getByText('Подтвердил: QA-WORK Архитектор.',{exact:false})).toBeVisible()
  expect(submissions).toEqual([{expected_revision:4},{expected_revision:4}])
  await expect(begin).toHaveCount(0)
  drift=true
  await page.reload()
  await open()
  await read.click()
  await expect(reconcile.getByText('Текущая сверка больше не совпадает с планом.',{exact:false})).toBeVisible()
  await expect(reconcile.getByText('Подтвердил: QA-WORK Архитектор.',{exact:false})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  expect(submissions).toHaveLength(2)
})
