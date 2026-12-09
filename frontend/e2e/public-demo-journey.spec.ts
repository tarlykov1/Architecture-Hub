import {expect,test} from '@playwright/test'

const portal='Демо: портал сотрудников'
const directory='Демо: каталог персонала'
const flow='Демо: портал запрашивает сведения из каталога'
const process='Демо: обновление профиля сотрудника'

for(const width of [1440,390]){
 test(`guest can follow one synthetic system, flow and process at ${width}px without data API requests`,async({page})=>{
  await page.setViewportSize({width,height:900})
  const requests:string[]=[]
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',request=>{
   const path=new URL(request.url()).pathname
   if(path.startsWith('/api/'))requests.push(request.method()+' '+path)
  })
  await page.goto('/')
  const intro=page.getByRole('region',{name:'Познакомиться с хабом'})
  const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
  await expect(nav.getByRole('button',{name:'Системы',exact:true})).toBeVisible()
  await expect(nav.getByRole('button',{name:'Потоки и связи',exact:true})).toBeVisible()
  await expect(intro.getByText('Как портал обновляет профиль сотрудника')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  await expect(map.locator('.react-flow__edge')).toHaveCount(1)

  await intro.getByRole('button',{name:'Найти ИС',exact:true}).click()
  await expect(page.getByRole('complementary',{name:'Карточка архитектурного объекта'}).getByRole('heading',{name:portal})).toBeVisible()
  await page.goBack()
  await expect(intro).toBeVisible()

  await intro.getByRole('button',{name:'Проследить поток',exact:true}).click()
  const flowCard=page.locator('.registrySelection').filter({has:page.getByRole('heading',{name:flow,exact:true})})
  await expect(flowCard).toBeVisible()
  await expect(flowCard).toContainText('DEMO-API-01 → DEMO-DIR-01')
  await expect(flowCard).toContainText('Запрос отдела вымышленного сотрудника')
  await page.goBack()
  await expect(intro).toBeVisible()

  await intro.getByRole('button',{name:'Посмотреть процесс',exact:true}).click()
  const passport=page.getByRole('dialog',{name:'Паспорт бизнес-процесса'})
  await expect(passport.getByRole('heading',{name:process,exact:true})).toBeVisible()
  const links=passport.getByRole('region',{name:'Бизнес-связи процесса'})
  await expect(links.getByRole('button',{name:portal})).toBeVisible()
  await expect(links.getByRole('button',{name:directory})).toBeVisible()
  await passport.getByRole('button',{name:'Схема',exact:true}).click()
  await expect(passport.getByRole('region',{name:'Схема шагов бизнес-процесса'})).toContainText(flow)
  await expect(passport.getByRole('button',{name:'Сохранить паспорт'})).toHaveCount(0)
  await expect(passport.getByRole('button',{name:'Добавить связь с ИС'})).toHaveCount(0)
  expect(errors).toEqual([])
  expect(requests).toEqual(['GET /api/auth/mode'])
 })
}
