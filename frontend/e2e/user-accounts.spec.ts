import {test,expect} from '@playwright/test'

// The test server starts with ephemeral admin-only CI credentials.
test('administrator can open the individual-user management panel',async({page})=>{
 await page.route('**/api/auth/me',async route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:null,username:null,display_name:null,role:'admin',auth_kind:'service_key'})}))
 await page.route('**/api/auth/users',async route=>route.fulfill({status:200,contentType:'application/json',body:'[]'}))
 await page.addInitScript(()=>{
  sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token')
 })
 await page.goto('/')
 await page.getByRole('button',{name:'Пользователи'}).click()
 const dialog=page.getByRole('dialog',{name:'Управление пользователями'})
 await expect(dialog).toBeVisible()
 await expect(dialog.getByRole('heading',{name:'Добавить пользователя'})).toBeVisible()
 await expect(dialog.getByLabel('Начальный пароль')).toHaveAttribute('type','password')
 await page.route('**/api/auth/runtime-version',route=>route.fulfill({status:404,body:'{}'}))
 await dialog.getByText('Версии приложения и базы').click()
 await expect(dialog.getByText('Сведения о версии API недоступны.')).toBeVisible()
 await page.route('**/api/auth/runtime-version',route=>route.fulfill({json:{
   api_revision:'a'.repeat(40),database_heads:['previous'],expected_heads:['current']
 }}))
 await dialog.getByRole('button',{name:'Обновить сведения'}).click()
 await expect(dialog.getByText('Ревизия базы отличается от ожидаемой.')).toBeVisible()
 await expect(dialog.getByText('Интерфейс и API собраны из разных коммитов.')).toBeVisible()
 // Reopen after the server changes; cached diagnostic results must not hide it.
 const summary=dialog.getByText('Версии приложения и базы')
 const missing=dialog.getByText('Нет отметки Alembic. Соответствие схемы базы не подтверждено.')
 await summary.click()
 await expect(summary.locator('..')).toHaveJSProperty('open', false)
 await page.route('**/api/auth/runtime-version',route=>route.fulfill({json:{
   api_revision:null,database_heads:[],expected_heads:['current']
 }}))
 await summary.click()
 await expect(missing).toBeVisible()
 await expect(dialog.getByText('Сравнить версии интерфейса и API не удалось.')).toBeVisible()
 // A successful HTTP response is not necessarily a valid diagnostic payload.
 await page.route('**/api/auth/runtime-version',route=>route.fulfill({json:{status:'ok'}}))
 await dialog.getByRole('button',{name:'Обновить сведения'}).click()
 await expect(dialog.getByText('Сведения о версии API недоступны.')).toBeVisible()
 await expect(missing).toHaveCount(0)
 const buildResponse=await page.request.get('/build-info.json')
 expect(buildResponse.ok()).toBeTruthy()
 const {revision}=await buildResponse.json() as {revision:string}
 await page.route('**/api/auth/runtime-version',route=>route.fulfill({json:{
   api_revision:revision,database_heads:['b','a'],expected_heads:['a','b']
 }}))
 await dialog.getByRole('button',{name:'Обновить сведения'}).click()
 await expect(dialog.getByText('Интерфейс и API собраны из одного коммита.')).toBeVisible()
 await expect(dialog.getByText('Ревизия базы соответствует сборке API.')).toBeVisible()
 await dialog.getByRole('button',{name:'Закрыть управление пользователями'}).click()
 await expect(dialog).toHaveCount(0)
})

test('new login dialog offers optional username and preserves legacy password path',async({page})=>{
 await page.goto('/')
 await page.getByRole('button',{name:'Войти в рабочее пространство'}).click()
 const dialog=page.getByRole('dialog',{name:'Вход в Architecture Hub'})
 await expect(dialog.getByLabel('Логин (для персонального доступа)')).toBeVisible()
 await expect(dialog.getByLabel('Пароль',{exact:true})).toHaveAttribute('type','password')
 await expect(dialog.getByText('Для прежнего общего пароля оставьте логин пустым.')).toBeVisible()
})


test('viewer signs in and the interface handles forbidden collections gracefully',async({page})=>{
 const username='qa-viewer'
 await page.route('**/api/auth/login',async route=>{
  const supplied=route.request().postDataJSON() as {username:string;password:string}
  expect(supplied.username).toBe(username)
  await route.fulfill({status:200,contentType:'application/json',
   body:JSON.stringify({access_token:'mock-individual-session',token_type:'bearer',expires_in:28800})})
 })
 await page.route('**/api/auth/me',async route=>route.fulfill({
  status:200,contentType:'application/json',
  body:JSON.stringify({id:'123e4567-e89b-42d3-a456-426614174000',username,display_name:'QA Viewer',role:'viewer',auth_kind:'named_user'})
 }))
 for(const path of ['/api/infra','/api/flows','/api/networks','/api/network-interfaces']){
  await page.route('**'+path,async route=>route.fulfill({
   status:403,contentType:'application/json',body:'{"detail":"Insufficient permissions"}'
  }))
 }
 await page.goto('/')
 await page.getByRole('button',{name:'Войти в рабочее пространство'}).click()
 const login=page.getByRole('dialog',{name:'Вход в Architecture Hub'})
 await login.getByLabel('Логин (для персонального доступа)').fill(username)
 await login.getByLabel('Пароль',{exact:true}).fill('only-a-test-password')
 await login.getByRole('button',{name:'Войти',exact:true}).click()
 await expect(page.getByRole('button',{name:'Выйти'})).toBeVisible()
 await expect(page.getByText('QA Viewer · Наблюдатель')).toBeVisible()
 await expect(page.getByRole('button',{name:'Пользователи'})).toHaveCount(0)
 await page.reload()
 await expect(page.getByText('QA Viewer · Наблюдатель')).toBeVisible()
})


test('viewer sees read-only sections without unavailable create and edit controls',async({page})=>{
 await page.route('**/api/auth/me',async route=>route.fulfill({
  status:200,contentType:'application/json',
  body:JSON.stringify({id:'123e4567-e89b-42d3-a456-426614174000',
   username:'limited.viewer',display_name:'Limited Viewer',role:'viewer',auth_kind:'named_user',
   permissions:{systems:'read',business:'read',diagrams:'read',incidents:'read',views:'read',board:'read'}})
 }))
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/systems')
 const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
 await expect(page.getByText('Limited Viewer · Наблюдатель')).toBeVisible()
 await expect(nav.getByRole('button',{name:'Компоненты',exact:true})).toHaveCount(0)
 await expect(nav.getByRole('button',{name:'Потоки',exact:true})).toHaveCount(0)
 await expect(page.getByRole('button',{name:'Создать ИС'})).toHaveCount(0)
 await expect(page.getByRole('button',{name:'Создать схему'})).toHaveCount(0)
 await expect(page.getByRole('status').filter({hasText:'только для просмотра'})).toBeVisible()
 // A bookmarked restricted URL may not bypass the navigation policy.
 await page.goto('/networks')
 await expect(page.getByRole('button',{name:'Потоки и связи',exact:true})).toBeVisible()
 await expect(page).toHaveURL(/\/flows\?map=business$/)
})

test('revoked personal session clears protected data and returns to demo',async({page})=>{
 let revoked=false
 await page.route('**/api/auth/me',async route=>route.fulfill({
  status:revoked?401:200,contentType:'application/json',
  body:revoked?'{"detail":"Authentication required"}':JSON.stringify({
   id:'123e4567-e89b-42d3-a456-426614174000',username:'qa.viewer',
   display_name:'QA Viewer',role:'viewer',auth_kind:'named_user',
   permissions:{systems:'read',business:'read',diagrams:'read',incidents:'read',views:'read',board:'read'}})
 }))
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','mock-individual-session'))
 await page.goto('/')
 await expect(page.getByRole('button',{name:'Выйти'})).toBeVisible()
 revoked=true
 await page.reload()
 await expect(page.getByRole('button',{name:'Войти в рабочее пространство'})).toBeVisible()
 await expect(page.getByRole('status').filter({hasText:'Демонстрационный режим'})).toBeVisible()
 expect(await page.evaluate(()=>sessionStorage.getItem('architecture-hub:access-token:session'))).toBeNull()
 await expect(page.getByRole('status').filter({hasText:'Сеанс завершился'})).toBeVisible()
})


test('security role can edit networks in topology but not data flows',async({page})=>{
 await page.route('**/api/auth/me',async route=>route.fulfill({
  status:200,contentType:'application/json',
  body:JSON.stringify({id:'123e4567-e89b-42d3-a456-426614174001',
   username:'security.user',display_name:'Security User',role:'security',auth_kind:'named_user',
   permissions:{systems:'read',infrastructure:'read',networks:'write',flows:'read',diagrams:'read',views:'read',board:'read'}})
 }))
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/topology')
 await expect(page.getByText('Security User · ИБ')).toBeVisible()
 await page.getByRole('button',{name:'Редактировать топологию'}).click()
 await expect(page.getByRole('button',{name:'+ Создать сеть'})).toBeVisible()
 await expect(page.getByRole('button',{name:'+ Создать поток'})).toHaveCount(0)
 await expect(page.getByRole('button',{name:'Редактировать паспорт'})).toHaveCount(0)
})
