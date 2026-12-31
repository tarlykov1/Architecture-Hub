import { test, expect, type Page, type APIRequestContext, type Request } from '@playwright/test'
import { checkPublishedBuild, expectedReleaseRevision } from './release-revision.mjs'

async function saveLocalEvidence(page:Page, options:Parameters<Page['screenshot']>[0]){
  if(!process.env.CI)await page.screenshot(options)
}

// Differentiate browser egress failure from application errors. The static
// curl preflight succeeds even when Chromium cannot load a document.
async function navigateToTestSite(page:Page,request:APIRequestContext){
  const failures:string[]=[]
  const pending=new Map<Request,{kind:string,headers:boolean}>()
  page.on('request',req=>{
    const type=req.resourceType()
    pending.set(req,{kind:['document','script','stylesheet'].includes(type)?type:'other',headers:false})
  })
  page.on('response',response=>{const state=pending.get(response.request());if(state)state.headers=true})
  page.on('requestfinished',req=>pending.delete(req))
  page.on('requestfailed',failed=>{
    pending.delete(failed)
    if(failures.length>=8)return
    let path='unknown'
    try{path=new URL(failed.url()).pathname}catch{}
    failures.push(path+': '+(failed.failure()?.errorText||'request failed'))
  })
  let lastError:unknown=null
  let stage='HTTP navigation'
  // The VPS may be reachable by the CI HTTP client while hosted Chromium has
  // a transient proxy/DNS handshake timeout. Retry only before receiving a
  // document response, and never retry a real 4xx/5xx or a React/DOM failure.
  for(let attempt=0;attempt<2;attempt++){
    try{
      stage='HTTP navigation'
      const response=await page.goto('/',{waitUntil:'commit',timeout:16000})
      if(!response)throw new Error('Chromium received no document response')
      if(response.status()>=400)throw new Error('Chromium received HTTP '+response.status())
      stage='DOM readiness'
      await page.waitForLoadState('domcontentloaded',{timeout:14000})
      return
    }catch(error){
      lastError=error
      const transient=stage==='HTTP navigation'&&error instanceof Error&&/Timeout|net::ERR_CONNECTION|net::ERR_TIMED_OUT/i.test(error.message)
      if(!transient||attempt===1)break
      // A fresh blank page discards the cancelled navigation without changing
      // the anonymous browser context for the next try.
      await page.goto('about:blank',{waitUntil:'commit',timeout:3000}).catch(()=>{})
    }
  }
  let probe='HTTP probe failed'
  try{
    const check=await request.get('/build-info.json',{timeout:8000,headers:{'Cache-Control':'no-cache'}})
    probe='Node HTTP probe: '+check.status()
  }catch(error){
    probe='Node HTTP probe error: '+(error instanceof Error?error.name:String(error))
  }
  // Fixed counters only: identify response-header vs body stalls without
  // exposing request URLs, headers, names, contents or proxy credentials.
  const counts=['document','script','stylesheet','other'].flatMap(kind=>[
    [...pending.values()].filter(r=>r.kind===kind&&!r.headers).length,
    [...pending.values()].filter(r=>r.kind===kind&&r.headers).length,
  ])
  throw new Error(
    'Live QA browser '+stage+' failed after guarded navigation; '+probe+
    '; Chromium request failures: '+(failures.join('; ')||'none observed')+
    '; AH_PENDING '+counts.join(',')+'; original error: '+(lastError instanceof Error?lastError.message:String(lastError))
  )
}

async function checkBuildVersion(page: import('@playwright/test').Page) {
  const badge = page.getByLabel('Версия сборки',{exact:true})
  await expect(badge).toBeVisible()
  const expected = expectedReleaseRevision(process.env)
  if (expected) {
    await expect(badge, 'The browser must run the deployed revision, not a stale JS bundle')
      .toHaveAttribute('title', new RegExp('^Frontend: ' + expected + ' ·'))
  }
}

test('test server: navigation, viewport and deployed build revision', async ({ page, request }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await navigateToTestSite(page,request)
  await checkBuildVersion(page)
  await expect(page.getByRole('button', { name: /^(Выйти|Выйти из авторизованного режима)$/ })).toHaveCount(0)
  // The test stand must render its public view without injected credentials.
  await expect(page.getByRole('navigation', { name: 'Разделы архитектуры' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Главная карта архитектуры' })).toBeVisible()
  await saveLocalEvidence(page,{ path: testInfo.outputPath('01-overview.png'), fullPage: true })

  const sections = ['Системы', 'Компоненты', 'Потоки', 'Потоки и связи']
  for (const section of sections) {
    await switchSection(page, section)
    await checkBuildVersion(page)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
    expect(overflow, `Horizontal overflow in ${section} at ${testInfo.project.name}`).toBe(false)
    await saveLocalEvidence(page,{ path: testInfo.outputPath('section-' + section + '.png'), fullPage: true })
  }

  expect(errors).toEqual([])
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
  expect(horizontalOverflow).toBe(false)
})

test('test server: deployed revision is available without authentication', async ({ request }) => {
  const expected = expectedReleaseRevision(process.env)
  const path = expected ? '/build-info.json?verify=' + expected : '/build-info.json'
  const response = await request.get(path, { headers: { 'Cache-Control': 'no-cache' } })
  expect(response.ok()).toBeTruthy()
  const published = checkPublishedBuild(await response.json(), expected)
  console.log(expected ? `Expected and published frontend: ${published}` : `Published frontend (smoke only): ${published}`)
})

async function switchSection(page: import('@playwright/test').Page, section: string) {
  if(section==='Потоки'){
    await switchSection(page,'Потоки и связи')
    await page.getByRole('button',{name:'Потоки данных',exact:true}).click()
    await page.getByRole('button',{name:'Реестр потоков',exact:true}).click()
    return
  }
  if(section==='Компоненты'){
    await switchSection(page,'Системы')
    await page.locator('.systemsWorkspaceActions').getByRole('button',{name:'Компоненты',exact:true}).click()
    return
  }
  const nav = page.getByRole('navigation', { name: 'Разделы архитектуры' })
  await nav.getByRole('button',{name:section,exact:true}).click()
}

test('test server: system passport and navigation remain clickable', async ({ page, request }, testInfo) => {
  await navigateToTestSite(page,request)
  await switchSection(page, 'Системы')
  const registry = page.getByRole('region', { name: 'Реестр информационных систем' })
  await expect(registry).toBeVisible()
  const passportAction = registry.getByRole('button', { name: 'Паспорт', exact: true }).first()
  if (await passportAction.count()) {
    await passportAction.click()
    const inspector = page.getByLabel('Карточка архитектурного объекта')
    await expect(inspector).toBeVisible()
    // PDn metadata is intentionally optional for older IS records.
    await expect(inspector.getByRole('region', { name: 'ПДн и классы защиты' })).toBeVisible()
  } else {
    // No seeded objects is a valid state; record actions cannot be smoke-tested.
    await expect(registry.getByRole('status')).toBeVisible()
  }
  await saveLocalEvidence(page,{ path: testInfo.outputPath('system-passport.png'), fullPage: true })
  // Regression: opening an inspector must not block the top navigation.
  await switchSection(page, 'Компоненты')
  await checkBuildVersion(page)
})

test('test server: component registry exposes a passport action', async ({ page, request }, testInfo) => {
  // In the explicitly enabled open-access test mode the registry initially
  // renders zero while its real collection is being loaded. Observe the
  // existing browser GET, never issue a second request or write a record.
  const loaded=page.waitForResponse(response=>
    new URL(response.url()).pathname==='/api/infra'&&response.request().method()==='GET',
    {timeout:30000}).then(async response=>{
      if(!response.ok())throw new Error('Component registry request: HTTP '+response.status())
      const rows=await response.json()
      if(!Array.isArray(rows))throw new Error('Component registry response is not an array')
      return {count:rows.length,error:null}
    }).catch(error=>({count:null,error:String(error)}))
  await navigateToTestSite(page,request)
  await checkBuildVersion(page)
  const openAccess=await page.locator('.approvalSignInButton').count()>0
  await switchSection(page, 'Компоненты')
  await page.getByRole('group', { name: 'Представление компонентов' })
    .getByRole('button', { name: 'Реестр', exact: true }).click()
  const registry = page.getByRole('region', { name: 'Архитектурный реестр' })
  await expect(registry).toBeVisible()
  const openAction = registry.getByRole('button', { name: 'Открыть', exact: true }).first()
  if(openAccess){
    const result=await loaded
    expect(result.error,'Open-access registry must actually finish loading').toBeNull()
    await expect(registry.getByText('Компонентов: '+result.count,{exact:true})).toBeVisible()
    if(result.count===0){
      await expect(openAction).toHaveCount(0)
      await saveLocalEvidence(page,{path:testInfo.outputPath('component-passport.png'),fullPage:true})
      return
    }
  }
  // Public synthetic demo has known seeded records; it cannot pass as empty.
  // For a nonempty open registry, assert the real action rather than racing
  // a transient empty state with a non-retrying locator.count().
  await expect(openAction).toBeVisible()
  await openAction.click()
  await expect(page.getByRole('dialog', { name: /^Карточка компонента / })).toBeVisible()
  await saveLocalEvidence(page,{ path: testInfo.outputPath('component-passport.png'), fullPage: true })
})

test('test server: overview diagram zoom controls work without blocking overlay', async ({ page, request }, testInfo) => {
  await navigateToTestSite(page,request)
  await expect(page.locator('.react-flow__viewport').first()).toBeVisible()
  const controls = page.locator('.react-flow__controls').first()
  await expect(controls).toBeVisible()
  const viewport = page.locator('.react-flow__viewport').first()
  const getScale = async () => viewport.evaluate(element => {
    const transform = getComputedStyle(element).transform
    if (transform === 'none') return 1
    const matrix = new DOMMatrixReadOnly(transform)
    return Math.hypot(matrix.a, matrix.b)
  })
  // Live QA must compare two user zoom levels, not an uninitialized CSS
  // transform (scale=1) with the later overview AutoFit (e.g. scale=0.24).
  // Wait for actual graph nodes and two matching transforms across the 300ms
  // layout settle window before taking a baseline.
  await expect(viewport.locator('.react-flow__node').first()).toBeVisible()
  const transform = () => viewport.evaluate(element => getComputedStyle(element).transform)
  await expect.poll(async () => {
    const before = await transform()
    await page.waitForTimeout(400)
    return before !== 'none' && before === await transform()
  }, { timeout: 12000, message: 'Wait for the overview viewport to finish initial AutoFit' }).toBe(true)
  const initialScale = await getScale()
  await controls.locator('.react-flow__controls-zoomin').click()
  await expect.poll(getScale, { message: 'Zoom in must increase the actual canvas scale' }).toBeGreaterThan(initialScale + 0.01)
  const zoomedScale = await getScale()
  await controls.locator('.react-flow__controls-zoomout').click()
  await expect.poll(getScale, { message: 'Zoom out must decrease the actual canvas scale' }).toBeLessThan(zoomedScale - 0.01)
  await saveLocalEvidence(page,{ path: testInfo.outputPath('overview-after-zoom.png'), fullPage: true })
  await switchSection(page, 'Потоки')
  // Viewing flows must not create a full-page pseudo-element that steals pointer events.
  const overlay = await page.evaluate(() => {
    const style = getComputedStyle(document.body, '::before')
    return { content: style.content, pointerEvents: style.pointerEvents }
  })
  expect(overlay.content === 'none' || overlay.pointerEvents === 'none').toBeTruthy()
  await switchSection(page, 'Потоки и связи')
  await checkBuildVersion(page)
})
