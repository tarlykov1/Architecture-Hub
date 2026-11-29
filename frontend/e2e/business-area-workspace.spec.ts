import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

test('business areas scope processes and links across both views',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const categories=[{id:'hr',name:'Кадры'},{id:'finance',name:'Финансы'}]
  const processes=[{id:'hire',category_id:'hr',name:'Приём сотрудника'},{id:'invoice',category_id:'finance',name:'Оплата счёта'}]
  const systems=[{id:'hr-is',kind:'system',name:'Кадровая ИС',attributes:{}},{id:'sd-is',kind:'system',name:'Сервис заявок',attributes:{}}]
  const responses:Record<string,unknown>={
    '/api/auth/me':{role:'admin',auth_kind:'development'},
    '/api/objects':systems,
    '/api/business/categories':categories,
    '/api/business/processes':processes,
    '/api/business/system-links':systems.map(system=>({id:system.id,process_id:'hire',system_id:system.id,role:'supporting'})),
    '/api/business/process-passports/hire':{...processes[0],process_id:'hire',steps:[],status:'draft',revision:1},
  }
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    return route.fulfill({json:responses[path]??publicDemoResponse(path)})
  })
  await page.goto('/flows?map=business')
  const areas=page.getByRole('group',{name:'Выбор бизнес-областей'})
  const views=page.getByRole('group',{name:'Представление бизнес-архитектуры'})
  await areas.getByRole('button',{name:'Кадры'}).click()
  await page.getByRole('button',{name:'Процессы выбранных областей',exact:true}).click()
  await expect(page.getByRole('button',{name:'Оплата счёта',exact:true})).toHaveCount(0)
  await views.getByRole('button',{name:'Бизнес-связи'}).click()
  await expect(areas.getByRole('button',{name:'Кадры'})).toHaveAttribute('aria-pressed','true')
  await expect(page).toHaveURL(/view=map.*area=business%3Ahr/)
  await page.reload()
  const context=page.getByRole('region',{name:'Связанные бизнес-процессы'})
  await context.getByRole('button',{name:'Приём сотрудника'}).click()
  const passport=page.getByRole('dialog',{name:'Паспорт бизнес-процесса'})
  const links=passport.getByRole('region',{name:'Бизнес-связи процесса'})
  await expect(links.getByRole('button',{name:'Кадровая ИС'})).toBeVisible()
  await expect(links.getByRole('button',{name:'Сервис заявок'})).toBeVisible()
  await links.getByRole('button',{name:'Кадровая ИС'}).click()
  await expect(page.getByRole('region',{name:'Связанные бизнес-процессы'}).getByRole('button',{name:'Приём сотрудника'})).toBeVisible()
  await page.goBack()
  await expect(areas.getByRole('button',{name:'Кадры'})).toHaveAttribute('aria-pressed','true')
  await views.getByRole('button',{name:'Процессы выбранных областей'}).click()
  await expect(page.getByRole('button',{name:'Приём сотрудника',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Оплата счёта',exact:true})).toHaveCount(0)
  await areas.getByRole('button',{name:'Все области'}).click()
  await expect(page.getByRole('button',{name:'Оплата счёта',exact:true})).toBeVisible()
})
