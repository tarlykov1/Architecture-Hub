import { test, expect, type APIRequestContext } from '@playwright/test'

async function login(request: APIRequestContext, role: string) {
  const response = await request.post('/api/auth/login', { maxRedirects: 0, data: {
    username:'qa-'+role, password:process.env.ARCH_HUB_QA_PASSWORD!,
  }})
  expect(response.status()).toBe(200)
  return (await response.json()).access_token as string
}

test('published decision receipt is readable in only the correct IS journal', async ({ request, page }) => {
  const architect = await login(request,'architect')
  const owner = await login(request,'business_owner')
  const admin = await login(request,'admin')
  async function write(method:string,path:string,data:unknown,status:number,token=architect) {
    const response=await request.fetch(path,{method,data,maxRedirects:0,headers:{Authorization:'Bearer '+token}})
    expect(response.status(),path).toBe(status)
    return response.json()
  }
  const suffix=crypto.randomUUID().slice(0,8)
  const name='QA-WORK-Audit-IS-'+suffix
  const vmName='QA-WORK-Audit-VM-'+suffix
  const title='QA-WORK-Audit-decision-'+suffix
  const actual=await write('POST','/api/objects',{kind:'system',name},201)
  const peer=await write('POST','/api/objects',{kind:'system',name:'QA-WORK-Audit-other-'+suffix},201)
  const vm=await write('POST','/api/infra',{kind:'vm',name:vmName,system_id:actual.id},201)
  await write('POST','/api/infra',{kind:'vm',name:'QA-WORK-Audit-other-VM-'+suffix,system_id:peer.id},201)
  const draft=await write('POST','/api/technical-decisions',{title,system_id:actual.id},201)
  const uri='/api/technical-decisions/'+draft.id
  const planned=await write('PUT',uri,{title,expected_revision:draft.revision,required_services:['business_owner'],existing_changes:[
    {kind:'system',id:actual.id,action:'update',fields:{description:'QA-WORK System planned'}},
    {kind:'vm',id:vm.id,action:'update',fields:{description:'QA-WORK VM planned'}},
  ]},200)
  const submitted=await write('POST',uri+'/submit',{expected_revision:planned.revision},200)
  const approved=await write('POST',uri+'/review',{expected_revision:submitted.revision,verdict:'approved'},200,owner)
  const published=await write('POST',uri+'/publish',{expected_revision:approved.revision},200)
  await write('PUT','/api/objects/'+actual.id,{kind:'system',name,description:'QA-WORK System planned'},200,admin)
  await write('PUT','/api/infra/'+vm.id,{kind:'vm',name:vmName,system_id:actual.id,description:'QA-WORK VM planned'},200,admin)

  // This suite captures no artifacts and matches only the disposable loopback browser.
  await page.context().route('**/*', route =>
    new URL(route.request().url()).origin === 'http://127.0.0.1:5182' ? route.continue() : route.abort(),
  )
  await page.addInitScript((token) => {
    if(location.origin==='http://127.0.0.1:5182')sessionStorage.setItem('architecture-hub:access-token:session',token)
  },architect)
  await page.goto('/decisions')
  await page.getByRole('button',{name:title,exact:true}).click()
  const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
  await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
  const reconciliation=inspector.getByRole('region',{name:'Сверка с реестром'})
  await reconciliation.getByRole('button',{name:'Сверить с реестром',exact:true}).click()
  await expect(reconciliation.getByText('Совпадает с планом',{exact:true})).toHaveCount(2)
  await reconciliation.getByRole('button',{name:'Подтвердить внедрение',exact:true}).click()
  await reconciliation.getByRole('button',{name:'Записать подтверждение',exact:true}).click()
  await expect(reconciliation.getByText('Подтвердил: QA-WORK architect.',{exact:false})).toBeVisible()

  const dialog=page.getByRole('dialog',{name:'Журнал изменений архитектуры'})
  const receipt=dialog.getByRole('listitem').filter({hasText:'Подтверждена сверка внедрения технического решения'})
  async function openJournal() {
    await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема'}).click()
    await page.getByRole('button',{name:'Редактировать схему',exact:true}).click()
    await page.getByRole('region',{name:'Редактор архитектурной схемы'}).getByRole('button',{name:'История изменений'}).click()
    await expect(dialog.getByRole('button',{name:'Текущая ИС'})).toHaveAttribute('aria-pressed','true')
  }
  await page.goto('/components?system='+actual.id)
  await openJournal()
  await expect(receipt).toHaveCount(1)
  await expect(receipt.getByText('Ревизия решения: '+published.revision+' · Проверено изменений: 2',{exact:true})).toBeVisible()
  await expect(receipt.locator('details')).not.toHaveAttribute('open','')
  await expect(receipt).not.toContainText('1 операций')
  await page.reload()
  await openJournal()
  await expect(receipt).toHaveCount(1)
  await expect(receipt.getByText(/Проверено изменений: 2/)).toBeVisible()

  await page.goto('/components?system='+peer.id)
  await openJournal()
  await expect(dialog.getByText('Создан компонент QA-WORK-Audit-other-VM-'+suffix,{exact:false})).toBeVisible()
  await expect(receipt).toHaveCount(0)
})
