import {expect,test} from '@playwright/test'

for (const width of [390,1440]) {
  test('leaving a registry clears its selection at '+width+'px',async({page,request})=>{
    await page.setViewportSize({width,height:900})
    await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
    const name='QA-Selection-'+width+'-'+Date.now()
    async function create(path:string,data:Record<string,string>) {
      const response=await request.post('http://127.0.0.1:8001/api/'+path,{data})
      expect(response.status(),await response.text()).toBe(201)
      return (await response.json()).id as string
    }
    const system=await create('objects',{name:name+'-ИС',kind:'system'})
    const category=await create('business/categories',{name})
    const process=await create('business/processes',{name,category_id:category})
    await create('business/system-links',{system_id:system,process_id:process,role:'supporting'})
    await create('networks',{name:name+'-VRF',kind:'vrf'})

    await page.goto('/business')
    const processRow=page.getByRole('button',{name,exact:true})
    await processRow.click()
    const processCard=page.getByRole('complementary',{name:'Карточка: '+name,exact:true})
    const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
    async function navigate(section:'Системы'|'Бизнес-процессы'|'Сети') {
      if(width===390) await nav.getByLabel('Выбрать раздел',{exact:true}).click()
      else if(section==='Бизнес-процессы') await nav.getByLabel('Другие разделы',{exact:true}).click()
      const name=width===390&&section==='Сети'?'Реестр сетей':section
      await nav.getByRole('button',{name,exact:true}).click()
    }
    await expect(processCard).toBeVisible()
    await navigate('Системы')
    await navigate('Бизнес-процессы')
    await expect(processRow).toHaveAttribute('aria-pressed','false')
    await expect(processCard).toHaveCount(0)
    await processRow.click()
    await processCard.getByRole('button',{name:name+'-ИС',exact:true}).click()
    const passport=page.getByLabel('Карточка архитектурного объекта',{exact:true})
    await expect(passport).toBeVisible()
    await expect(passport).toContainText(name+'-ИС')
    await expect(page).toHaveURL(new RegExp('/systems\\?[^#]*passport='+system))
    await page.goBack()
    await expect(processRow).toHaveAttribute('aria-pressed','false')
    await expect(processCard).toHaveCount(0)
    await expect(passport).toHaveCount(0)

    await navigate('Сети')
    const networkRow=page.getByRole('button',{name:name+'-VRF',exact:true})
    await networkRow.click()
    const networkCard=page.getByRole('complementary',{name:'Карточка: '+name+'-VRF',exact:true})
    await expect(networkCard).toBeVisible()
    await page.goBack()
    await expect(processRow).toBeVisible()
    await page.goForward()
    await expect(networkRow).toHaveAttribute('aria-pressed','false')
    await expect(networkCard).toHaveCount(0)
  })
}

test('cancelling Back preserves the draft and the original forward history',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.goto('/systems')
  const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
  await nav.getByRole('button',{name:'Сети',exact:true}).click()
  await expect(page).toHaveURL(/\/networks$/)
  await nav.getByRole('button',{name:'Потоки и связи',exact:true}).click()
  await expect(page).toHaveURL(/\/flows\?map=business$/)
  await page.goBack()
  await page.getByRole('button',{name:'Создать сеть'}).click()
  const editor=page.getByRole('dialog',{name:'Редактор сети'})
  const field=editor.getByRole('textbox',{name:'Название'})
  await field.fill('Несохранённая сеть')

  const cancel=page.waitForEvent('dialog').then(async prompt=>{
    expect(prompt.type()).toBe('confirm')
    await prompt.dismiss()
  })
  await Promise.all([cancel,page.goBack()])
  await expect(page).toHaveURL(/\/networks$/)
  await expect(field).toHaveValue('Несохранённая сеть')

  const accept=page.waitForEvent('dialog').then(prompt=>prompt.accept())
  await Promise.all([accept,page.goBack()])
  await expect(page).toHaveURL(/\/systems$/)
  await expect(editor).toHaveCount(0)
  await page.goForward()
  await expect(page).toHaveURL(/\/networks$/)
  await expect(page.getByRole('heading',{name:'Сети',exact:true})).toBeVisible()
  await expect(editor).toHaveCount(0)
  await page.goForward()
  await expect(page).toHaveURL(/\/flows\?map=business$/)
  await expect(page.getByRole('region',{name:'Главная карта архитектуры'})).toBeVisible()
})
