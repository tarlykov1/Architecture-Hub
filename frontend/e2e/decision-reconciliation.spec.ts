import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

for(const width of [1440,390])test('published decision compares registry values without writing at '+width+'px',async({page})=>{
  const id='qa-reconcile-'+width,systemId='qa-system-'+width,title='QA-WORK-Сверка '+width
  const vmId='qa-vm-'+width
  const decision={
    id,title,system_id:systemId,status:'published',author:'QA',revision:4,
    updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],
    review_history:[],comments:[],proposed_vms:[],proposed_flows:[],base_changed:true,
    existing_changes:[{kind:'vm',id:vmId,action:'update',fields:{description:'По проекту'},
      before:{name:'Компонент',description:'До изменений'},after:{name:'Компонент',description:'По проекту'}}],
  }
  let reads=0
  const writes:string[]=[]
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(!['GET','HEAD','OPTIONS'].includes(req.method()))writes.push(req.method()+' '+path)
    if(path.endsWith('/reconciliation')){
      reads++
      if(reads===2)return route.fulfill({status:503,json:{detail:'QA outage'}})
      const actual=reads===1?'Факт отличается':'По проекту'
      return route.fulfill({json:{revision:4,checks:[{kind:'vm',id:vmId,name:'Компонент',action:'update',
        result:reads===1?'differs':'matches',fields:[{key:'description',before:'До изменений',planned:'По проекту',actual}]},
        {kind:'new_business_link',id:'qa-process',name:'Процесс по плану',action:'create',
          result:reads===1?'missing_link':'ambiguous_link',
          fields:[{key:'role',before:null,planned:'Ведущая ИС',actual:null}]}]}})
    }
    const data:Record<string,unknown>={
      '/api/technical-decisions':[decision],
      ['/api/technical-decisions/'+id]:decision,
      '/api/objects':[{id:systemId,name:'QA-WORK-Система',kind:'system',status:'active',attributes:{}}],
      '/api/auth/mode':{open_access:false},
      '/api/auth/me':{role:'admin',auth_kind:'development',permissions:{decisions:'write'}},
    }
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  const reconcile=inspector.getByRole('region',{name:'Сверка с реестром'})
  expect(reads).toBe(0)
  await reconcile.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
  await expect(reconcile.getByText('Отличается от плана',{exact:true})).toBeVisible()
  await expect(reconcile.getByRole('row').nth(1).getByRole('cell')).toHaveText(['До изменений','По проекту','Факт отличается'])
  const link=reconcile.getByRole('article').filter({hasText:'Процесс по плану'})
  await expect(link.getByText('Связи нет в реестре',{exact:true})).toBeVisible()
  await expect(link.getByRole('row').nth(1).getByRole('cell')).toHaveText(['Связи не было','Ведущая ИС','Нет связи'])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  await expect(inspector.getByText('Перед публикацией потребуется', {exact:false})).toHaveCount(0)
  await reconcile.getByRole('button',{name:'Обновить сверку'}).click()
  await expect(reconcile.getByRole('alert')).toContainText('Не удалось сверить')
  await expect(reconcile.getByRole('table')).toHaveCount(0)
  await reconcile.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
  await expect(reconcile.getByText('Совпадает с планом',{exact:true})).toBeVisible()
  await expect(link.getByText('В реестре несколько связей для этой пары',{exact:true})).toBeVisible()
  await expect(link.getByRole('row').nth(1).getByRole('cell')).toHaveText(['Связи не было','Ведущая ИС','Неоднозначно'])
  expect(reads).toBe(3)
  expect(writes).toEqual([])
})
