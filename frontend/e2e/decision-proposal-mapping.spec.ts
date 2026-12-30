import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'
for(const width of [1440,390])test('published proposals need explicit canonical ID mapping at '+width,async({page})=>{
  const id='qa-proposal-'+width,systemId='qa-system-'+width,title='QA-WORK-Сопоставление '+width
  const uri='/api/technical-decisions/'+id
  const props=[{id:'pvm',name:'Новая ВМ',kind:'vm',system_id:systemId,x:0,y:0}]
  const proposedFlows=[{id:'pfl',name:'Новый поток',source_id:'pvm',target_id:'remote-vm',protocol:'HTTPS',port:'443'}]
  const items=[{id:'live-vm',name:'Новая ВМ',kind:'vm',system_id:systemId},{id:'other-vm',name:'Новая ВМ',kind:'vm',system_id:systemId},{id:'remote-vm',name:'Внешняя ВМ',kind:'vm',system_id:'remote'}].map(item=>({...item,details:{},description:'',parent_id:null}))
  const flows=[{id:'live-flow',name:'Новый поток',source_id:'live-vm',target_id:'remote-vm',protocol:'HTTPS',port:'443'},{id:'reverse-flow',name:'Новый поток',source_id:'remote-vm',target_id:'live-vm',protocol:'HTTPS',port:'443'}].map(item=>({...item,data_description:'',security:'unknown',schedule:'',verification:'draft'}))
  const decision={id,title,system_id:systemId,status:'published',author:'user:qa',revision:4,
    updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],
    review_history:[],comments:[],proposed_vms:props,proposed_flows:proposedFlows,base_changed:true,existing_changes:[]}
  type Mapping={kind:string;proposal_id:string;actual_id:string}
  let recorded:Mapping[]|null=null
  const previewRequests:Mapping[][]=[]
  const submissions:unknown[]=[]
  const receipt={audit_id:'qa-audit',confirmed_at:'2026-12-01T10:00:00Z',confirmed_by:'QA-WORK Архитектор'}
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname
    if(req.method()==='POST'&&path===uri+'/implementation-confirmation'){
      const payload=req.postDataJSON()
      submissions.push(payload);recorded=payload.mappings
      return route.fulfill({json:receipt})
    }
    if(path===uri+'/reconciliation'){
      const values:Mapping[]=req.method()==='POST'?req.postDataJSON().mappings:recorded||[]
      if(req.method()==='POST')previewRequests.push(values)
      const vm=values.find(m=>m.kind==='vm')?.actual_id||null
      const flow=values.find(m=>m.kind==='flow')?.actual_id||null
      const matches=vm==='live-vm'&&flow==='live-flow'
      return route.fulfill({json:{revision:4,checks:[],implementation:{can_confirm:matches&&!recorded,matches_now:matches,receipt:recorded?receipt:null},new_checks:[
        {kind:'vm',id:'pvm',name:'Новая ВМ',action:'create',actual_id:vm,result:!vm?'unmapped':vm==='live-vm'?'matches':'differs',fields:[{key:'parent_id',before:null,planned:'',actual:vm?'':null}]},
        {kind:'flow',id:'pfl',name:'Новый поток',action:'create',actual_id:flow,result:!flow?'unmapped':!vm?'unresolved_endpoint':matches?'matches':'differs',fields:[{key:'source_id',before:null,planned:vm||'pvm',actual:flow?'live-vm':null}]},
      ]}})
    }
    const data:Record<string,unknown>={'/api/technical-decisions':[decision],[uri]:decision,
      '/api/objects':[{id:systemId,name:'QA-WORK-Система',kind:'system',status:'active',attributes:{}},{id:'remote',name:'Внешняя ИС',kind:'system',status:'active',attributes:{}}],
      '/api/infra':items,'/api/flows':flows,'/api/auth/mode':{open_access:false},
      '/api/auth/me':{id:'qa',role:'architect',auth_kind:'named_user',permissions:{decisions:'write',systems:'read',infrastructure:'read',flows:'read'}}}
    return route.fulfill({json:data[path]??publicDemoResponse(path)})
  })
  async function open(){
    await page.goto('/decisions')
    await page.getByRole('button',{name:title,exact:true}).click()
    await page.getByRole('complementary',{name:'Карточка технического решения'}).getByRole('button',{name:'Изменения',exact:true}).click()
  }
  await open()
  const panel=page.getByRole('region',{name:'Сверка с реестром'}),begin=panel.getByRole('button',{name:'Подтвердить внедрение',exact:true})
  await panel.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
  const vm=panel.getByRole('combobox',{name:'Соответствие Новая ВМ'}),flow=panel.getByRole('combobox',{name:'Соответствие Новый поток'})
  await expect(vm).toHaveValue('')
  await expect(vm.locator('option[value="remote-vm"]')).toHaveCount(0)
  await vm.selectOption('live-vm');await flow.selectOption('reverse-flow')
  await expect(begin).toHaveCount(0)
  await panel.getByRole('button',{name:'Обновить сверку'}).click()
  await expect(panel.getByText('Отличается от плана',{exact:true})).toBeVisible()
  await expect(begin).toHaveCount(0)
  await flow.selectOption('live-flow')
  await panel.getByRole('button',{name:'Обновить сверку'}).click()
  await expect(begin).toBeVisible()
  await vm.selectOption('other-vm')
  await expect(begin).toHaveCount(0)
  await vm.selectOption('live-vm')
  await panel.getByRole('button',{name:'Обновить сверку'}).click()
  await begin.click()
  await panel.getByRole('button',{name:'Записать подтверждение'}).click()
  await expect(panel.getByText('Подтвердил: QA-WORK Архитектор.',{exact:false})).toBeVisible()
  expect(previewRequests).toHaveLength(3)
  expect(submissions).toEqual([{expected_revision:4,mappings:[{kind:'vm',proposal_id:'pvm',actual_id:'live-vm'},{kind:'flow',proposal_id:'pfl',actual_id:'live-flow'}]}])
  await page.reload();await open()
  await panel.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
  await expect(panel.getByText('Канонический ID: live-vm')).toBeVisible()
  await expect(panel.getByText('Канонический ID: live-flow')).toBeVisible()
  await expect(begin).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
