import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'
import {readFile} from 'node:fs/promises'

for(const width of [1440,390])test('ADR saves exact revision, guards draft and preserves history at '+width+'px',async({page})=>{
  const id='qa-adr-'+width,systemId='qa-adr-system-'+width,title='QA-WORK-ADR '+width
  const base={id,title,system_id:systemId,status:'draft',author:'user:qa-account',revision:2,
    updated_at:'2026-12-01T10:00:00Z',description:'',required_services:['engineer'],approvals:[],
    review_history:[],comments:[],proposed_vms:[],proposed_flows:[],base_changed:false,existing_changes:[]}
  const refs=[{kind:'system',id:systemId,scope:'registered'}]
  let decision={...base},history:Array<Record<string,unknown>>=[],fail=true
  let writes=0
  const ledger=()=>({decision_id:id,revision:decision.revision,status:decision.status,current:history[0]||null,history,affected:refs})
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname
    if(path==='/api/technical-decisions/'+id+'/adr'){
      if(req.method()==='PUT'){
        const {expected_revision,...content}=req.postDataJSON()
        expect(expected_revision).toBe(decision.revision);writes++
        if(fail){fail=false;return route.fulfill({status:409,json:{detail:'Decision changed in another session'}})}
        decision={...decision,revision:decision.revision+1}
        history=[{audit_id:'audit-'+decision.revision,revision:decision.revision,actor:'QA',created_at:'2026-12-01T10:01:00Z',affected:refs,content},...history]
        return route.fulfill({json:{decision,adr:ledger()}})
      }
      return route.fulfill({json:ledger()})
    }
    const data:Record<string,unknown>={
      '/api/technical-decisions':[decision],['/api/technical-decisions/'+id]:decision,
      '/api/objects':[{id:systemId,name:'QA-WORK-System',kind:'system',status:'active',attributes:{}}],
      '/api/auth/mode':{open_access:false},'/api/auth/me':{id:'qa-account',role:'architect',auth_kind:'named_user',permissions:{decisions:'write'}}
    }
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:'ADR',exact:true}).click()
  const adr=inspector.getByRole('region',{name:'Архитектурное решение ADR'})
  await expect(adr.getByText('Обоснование пока не оформлено.')).toBeVisible()
  await adr.getByLabel('Принятое решение').fill('Изолированный компонент')
  await adr.getByLabel('Обоснование').fill('Не зависеть от продуктивной системы')
  await adr.getByLabel('Рассмотренные альтернативы').fill('Оставить как есть')
  await adr.getByLabel('Источники и ссылки на доказательства').fill('QA-DOC-1')
  await expect(inspector).toHaveAttribute('data-workspace-draft','true')
  page.once('dialog',dialog=>dialog.dismiss())
  await inspector.getByRole('button',{name:'Состав',exact:true}).click()
  await expect(adr.getByLabel('Обоснование')).toHaveValue('Не зависеть от продуктивной системы')
  await adr.getByRole('button',{name:'Сохранить ADR'}).click()
  await expect(adr.getByRole('alert')).toContainText('Decision changed')
  await expect(adr.getByLabel('Обоснование')).toHaveValue('Не зависеть от продуктивной системы')
  await adr.getByRole('button',{name:'Сохранить ADR'}).click()
  await expect(adr.getByText('Обоснование версии 3',{exact:false})).toBeVisible()
  await expect(inspector).toHaveAttribute('data-workspace-draft','false')
  await adr.getByText('Затронутые объекты текущего проекта',{exact:false}).click()
  await expect(adr.getByRole('group').filter({hasText:'Затронутые объекты текущего проекта'}).getByText(systemId,{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  const [download]=await Promise.all([page.waitForEvent('download'),adr.getByRole('button',{name:'Скачать ADR (Markdown)'}).click()])
  const content=await readFile((await download.path())!,'utf-8')
  expect(content).toContain('QA-DOC-1')
  expect(content).toContain(systemId)
  await adr.getByLabel('Обоснование').fill('Новые доказательства')
  await adr.getByRole('button',{name:'Сохранить ADR'}).click()
  await expect(adr.getByText('Обоснование версии 4',{exact:false})).toBeVisible()
  await adr.getByText('Версия 3 · QA',{exact:false}).click()
  await expect(adr.getByText('Не зависеть от продуктивной системы',{exact:true})).toBeVisible()
  expect(writes).toBe(3)
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await inspector.getByRole('button',{name:'ADR',exact:true}).click()
  await expect(adr.getByLabel('Обоснование')).toHaveValue('Новые доказательства')
  expect(writes).toBe(3)
  decision={...decision,revision:decision.revision+1}
  await page.reload()
  await page.getByRole('button',{name:title,exact:true}).click()
  await inspector.getByRole('button',{name:'ADR',exact:true}).click()
  await expect(adr.getByLabel('Обоснование')).toHaveValue('Новые доказательства')
  await adr.getByRole('button',{name:'Подтвердить актуальность ADR'}).click()
  await expect(adr.getByText('Обоснование версии 6',{exact:false})).toBeVisible()
  expect(writes).toBe(4)
})

test('ADR rejects wrong decision and a viewer only reads the saved record',async({page})=>{
  const id='qa-adr-viewer',title='QA-WORK-ADR viewer',systemId='qa-adr-reg'
  const decision={id,title,system_id:systemId,status:'published',author:'user:someone',revision:4,
    updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],
    review_history:[],comments:[],proposed_vms:[],proposed_flows:[],base_changed:false,existing_changes:[]}
  const record={audit_id:'audit-3',revision:3,actor:'Architect',created_at:'2026-12-01T10:00:00Z',
    affected:[],content:{decision:'Correct record',rationale:'QA evidence',alternatives:'',consequences:'',evidence:''}}
  let reads=0,writes=0,wrong=true
  await page.setViewportSize({width:390,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname
    if(req.method()!=='GET')writes++
    if(path.endsWith('/adr')){
      reads++
      const entry=wrong?{...record,content:{...record.content,decision:'Other decision'}}:record
      return route.fulfill({json:{decision_id:wrong?'wrong':id,revision:4,status:'published',
        current:entry,history:[entry],affected:[]}})
    }
    const data:Record<string,unknown>={'/api/technical-decisions':[decision],['/api/technical-decisions/'+id]:decision,
      '/api/objects':[{id:systemId,name:'QA-WORK-Registry',kind:'system',status:'active',attributes:{}}],
      '/api/auth/mode':{open_access:false},'/api/auth/me':{id:'viewer',role:'viewer',auth_kind:'named_user',permissions:{decisions:'read'}}}
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:'ADR',exact:true}).click()
  const adr=inspector.getByRole('region',{name:'Архитектурное решение ADR'})
  await expect(adr.getByRole('alert')).toContainText('Версия архитектурного решения изменилась')
  await expect(adr.getByText('Other decision')).toHaveCount(0)
  wrong=false
  await adr.getByRole('button',{name:'Повторить'}).click()
  await expect(adr.locator('dl').first().getByText('Correct record')).toBeVisible()
  await expect(adr.getByRole('textbox')).toHaveCount(0)
  await expect(adr.getByRole('button',{name:'Сохранить ADR'})).toHaveCount(0)
  expect(writes).toBe(0)
})
