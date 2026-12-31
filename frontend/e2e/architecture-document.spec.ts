import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const api='http://127.0.0.1:8001'
for(const width of [1440,390])test('exports canonical architecture dossier for one system at '+width,async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const name='Dossier '+width+' '+Date.now()
  const create=async(path:string,data:object)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return response.json()
  }
  const system=await create('/api/objects',{name,kind:'system',description:'Dossier fixture'})
  const item=await create('/api/infra',{name:'Infrastructure '+name,kind:'vm',system_id:system.id,details:{environment:'PROD',private:'DO-NOT-EXPORT'}})
  const another=await create('/api/objects',{name:'Unrelated '+name,kind:'system'})
  const unrelated=await create('/api/infra',{name:'Other infrastructure '+name,kind:'vm',system_id:another.id})
  await page.goto('/systems')
  const row=page.locator('.systemsTable tbody tr').filter({hasText:name}).filter({hasNotText:'Unrelated'})
  await expect(row).toHaveCount(1)
  await row.getByRole('button',{name,exact:true}).click()
  const button=page.getByRole('button',{name:'Скачать архитектурное описание (.md)',exact:true})
  await expect(button).toBeVisible()
  const path='/api/systems/'+system.id+'/architecture-document'
  await page.route('**'+path,route=>route.fulfill({status:200,json:{system_id:another.id,markdown:'Wrong system',fingerprint:'a'.repeat(64)}}),{times:1})
  await button.click()
  await expect(page.getByRole('alert')).toContainText('Снимок ИС не соответствует запросу')
  const download=page.waitForEvent('download')
  await button.click()
  const file=await download
  expect(file.suggestedFilename()).toMatch(/ArchitectureHub_.*_[a-f0-9]{12}\.md$/)
  const text=await readFile(await file.path(),'utf8')
  expect(text).toContain(system.id);expect(text).toContain(item.id)
  expect(text).not.toContain(unrelated.id);expect(text).not.toContain('DO-NOT-EXPORT')
  const [body]=text.split('\n---\nСформировано')
  const fingerprint=createHash('sha256').update(body).digest('hex')
  expect(text).toContain(fingerprint)
  expect(file.suggestedFilename()).toContain(fingerprint.slice(0,12))
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
