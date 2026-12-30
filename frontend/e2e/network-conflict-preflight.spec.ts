import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

for(const width of [1440,390])test(`IP overlap warning distinguishes routing domains before saving (${width})`,async({page})=>{
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const systems=[{id:'qa-is',kind:'system',name:'QA-WORK Network',status:'active',attributes:{}}]
 const items=['a','b','c','d'].map(id=>({id,system_id:'qa-is',kind:'vm',name:'Компонент '+id,details:{}}))
 const segments=['vrf-a','vrf-b'].map(id=>({id,kind:'vrf',name:id,verification:'verified'}))
 const interfaces=[
 {id:'nic-b',item_id:'b',name:'eth0',ip_address:'2001:0db8:0:0:0:0:0:7/64',vrf_id:'vrf-a',vlan_id:null,zone_id:null},
 {id:'nic-c',item_id:'c',name:'eth0',ip_address:'2001:db8::7/56',vrf_id:'vrf-b',vlan_id:null,zone_id:null},
 {id:'nic-d',item_id:'d',name:'eth0',ip_address:'2001:db8::7',vrf_id:null,vlan_id:null,zone_id:null},
 ]
 let writes=0
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(path==='/api/network-interfaces'&&req.method()==='POST'){
   writes++; const row={...req.postDataJSON(),id:'nic-new'};interfaces.push(row);return route.fulfill({status:201,json:row})
  }
  const responses:Record<string,unknown>={'/api/auth/me':{role:'admin',auth_kind:'development'},'/api/objects':systems,'/api/infra':items,'/api/networks':segments,'/api/flows':[],'/api/network-interfaces':interfaces}
  return route.fulfill({json:responses[path]??publicDemoResponse(path)})
 })
 await page.goto('/topology?component=a')
 await page.getByRole('button',{name:'Редактировать топологию',exact:true}).click()
 const inspector=page.getByRole('complementary',{name:'Выбранный объект топологии'})
 await inspector.getByRole('button',{name:'Сеть',exact:true}).click()
 await inspector.getByRole('button',{name:'+ Интерфейс',exact:true}).click()
 const editor=page.getByRole('dialog',{name:'Настройка сети компонента'})
 const ip=editor.getByRole('textbox',{name:'IP-адрес'})
 await ip.fill('2001:db8::7/128')
 await editor.getByRole('combobox',{name:'VRF',exact:true}).selectOption('vrf-a')
 const warning=editor.getByRole('status',{name:'Проверка IP-адреса'})
 await expect(warning).toContainText('В той же VRF: 1')
 await expect(warning).toContainText('VRF не определена для одной из сторон: 1')
 await expect(warning).toContainText('Компонент b')
 await expect(warning).not.toContainText('Компонент c')
 await editor.getByRole('button',{name:'Проверить изменения'}).click()
 expect(writes).toBe(0)
 await editor.getByRole('combobox',{name:'VRF',exact:true}).selectOption('vrf-b')
 await expect(warning).toContainText('Компонент c')
 await expect(warning).not.toContainText('Компонент b')
 await editor.getByRole('button',{name:'Проверить изменения'}).click()
 expect(writes).toBe(0)
 await editor.getByRole('button',{name:'Подтвердить и сохранить'}).click()
 await expect(editor).toHaveCount(0)
 expect(writes).toBe(1)
 expect(interfaces.find(n=>n.id==='nic-new')?.vrf_id).toBe('vrf-b')
 expect(interfaces.find(n=>n.id==='nic-b')?.ip_address).toBe('2001:0db8:0:0:0:0:0:7/64')
})
