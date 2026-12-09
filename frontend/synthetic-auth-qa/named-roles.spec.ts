import { test, expect } from '@playwright/test'

// Expected controls, deliberately independent of the permissions returned by the API.
const roles = [
  { role: 'admin', systems: true, network: 'write', business: 'write' },
  { role: 'architect', systems: true, network: 'read', business: 'write' },
  { role: 'engineer', systems: false, network: 'write', business: 'none' },
  { role: 'security', systems: false, network: 'write', business: 'none' },
  { role: 'business_owner', systems: false, network: 'none', business: 'write' },
  { role: 'viewer', systems: false, network: 'none', business: 'read' },
] as const

for (const { role, systems, network, business } of roles) {
  test('named '+role+' sees only permitted write actions', async ({ page }) => {
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === 'http://127.0.0.1:5182' ? route.continue() : route.abort(),
    )
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Войти в рабочее пространство' }).click()
    const dialog = page.getByRole('dialog', { name: 'Вход в Architecture Hub' })
    await dialog.getByLabel('Логин (для персонального доступа)').fill('qa-'+role)
    await dialog.getByLabel('Пароль', { exact: true }).fill(process.env.ARCH_HUB_QA_PASSWORD!)
    const loaded = page.waitForResponse(response => response.url().endsWith('/api/auth/me') && response.status() === 200)
    await dialog.getByRole('button', { name: 'Войти', exact: true }).click()
    const profile = await (await loaded).json()
    expect(profile.role).toBe(role)
    expect(profile.auth_kind).toBe('named_user')
    await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()

    const nav = page.getByRole('navigation', { name: 'Разделы архитектуры' })
    await nav.getByRole('button', { name: 'Системы', exact: true }).click()
    const createSystem = page.getByRole('button', { name: 'Создать ИС', exact: true })
    if(systems) await expect(createSystem).toBeVisible()
    else await expect(createSystem).toHaveCount(0)

    const businessTab = nav.getByRole('button', { name: 'Бизнес-процессы', exact: true })
    if(business === 'none') await expect(businessTab).toHaveCount(0)
    else {
      await businessTab.click()
      const createProcess = page.getByRole('button', { name: 'Создать процесс', exact: true })
      if(business === 'write') await expect(createProcess).toBeVisible()
      else await expect(createProcess).toHaveCount(0)
    }

    if(network !== 'none') {
      await nav.getByRole('button', { name: 'Сети', exact: true }).click()
      const createNetwork = page.getByRole('button', { name: 'Создать сеть', exact: true })
      if(network === 'write') await expect(createNetwork).toBeVisible()
      else await expect(createNetwork).toHaveCount(0)
    } else await expect(page.getByRole('button', { name: 'Создать сеть', exact: true })).toHaveCount(0)
  })
}
