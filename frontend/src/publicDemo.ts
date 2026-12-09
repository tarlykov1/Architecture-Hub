/** Public, synthetic-only demo. Never fetch production API data without a token. */
const ids={
 systemA:'11111111-1111-4111-8111-111111111111',
 systemB:'22222222-2222-4222-8222-222222222222',
 vmA:'33333333-3333-4333-8333-333333333333',
 vmB:'44444444-4444-4444-8444-444444444444',
 vmC:'55555555-5555-4555-8555-555555555555',
 flow:'66666666-6666-4666-8666-666666666666',
 zone:'77777777-7777-4777-8777-777777777777',
 nic:'88888888-8888-4888-8888-888888888888',
 crossFlow:'90000000-0000-4000-8000-000000000001',
 relation:'90000000-0000-4000-8000-000000000002',
 category:'90000000-0000-4000-8000-000000000003',
 process:'90000000-0000-4000-8000-000000000004',
 portalLink:'90000000-0000-4000-8000-000000000005',
 directoryLink:'90000000-0000-4000-8000-000000000006',
 step:'90000000-0000-4000-8000-000000000007',
}
const objects=[
 {id:ids.systemA,kind:'system',name:'Демо: портал сотрудников',description:'Вымышленная система для знакомства с редактором',status:'active',attributes:{}},
 {id:ids.systemB,kind:'system',name:'Демо: каталог персонала',description:'Синтетический источник данных',status:'active',attributes:{}},
]
const infra=[
 {id:ids.vmA,system_id:ids.systemA,parent_id:null,kind:'vm',name:'DEMO-WEB-01',description:'Веб-сервер портала',details:{purpose:'Frontend',environment:'DEMO'}},
 {id:ids.vmB,system_id:ids.systemA,parent_id:null,kind:'vm',name:'DEMO-API-01',description:'Сервис API',details:{purpose:'Backend',environment:'DEMO'}},
 {id:ids.vmC,system_id:ids.systemB,parent_id:null,kind:'vm',name:'DEMO-DIR-01',description:'Каталог сотрудников (вымышленные данные)',details:{purpose:'Directory',environment:'DEMO'}},
]
const demoProcess={id:ids.process,category_id:ids.category,name:'Демо: обновление профиля сотрудника',
 description:'Портал запрашивает у каталога обновлённые сведения для профиля. Все данные вымышлены.'}
const demoPassport={
 process_id:ids.process,category_id:ids.category,name:demoProcess.name,description:demoProcess.description,
 parent_id:null,owner:'Команда портала (пример)',participants:'Портал сотрудников и каталог персонала',
 result:'В профиле отображается обновлённый отдел',status:'active',revision:1,updated_at:null,
 steps:[{id:ids.step,position:0,name:'Получить сведения из каталога',description:'Портал обращается к каталогу персонала.',
  responsible:'Команда портала',input:'Идентификатор вымышленного сотрудника',output:'Название отдела',
  system_id:ids.systemA,component_id:ids.vmB,flow_id:ids.crossFlow,attribute_ids:[]}],
}
const flows=[
 {id:ids.flow,source_id:ids.vmA,target_id:ids.vmB,name:'Демо: запросы портала',data_description:'Синтетические запросы',protocol:'HTTPS',port:'443',security:'TLS',schedule:'online',verification:'draft'},
 {id:ids.crossFlow,source_id:ids.vmB,target_id:ids.vmC,name:'Демо: портал запрашивает сведения из каталога',
  data_description:'Запрос отдела вымышленного сотрудника',protocol:'HTTPS',port:'443',security:'TLS',schedule:'online',verification:'verified'},
]
export const publicDemoJourney={systemId:ids.systemA,flowId:ids.crossFlow,processId:ids.process}
const data:Record<string,unknown>={
 '/api/objects':objects,
 '/api/relations':[{id:ids.relation,source_id:ids.systemA,target_id:ids.systemB,kind:'depends_on',description:'Портал обращается к каталогу, чтобы обновить профиль.'}],
 '/api/diagrams':[],
 '/api/infra':infra,
 '/api/flows':flows,
 '/api/networks':[{id:ids.zone,name:'DEMO-ZONE',kind:'zone',description:'Вымышленная зона',verification:'draft'}],
 '/api/network-interfaces':[{id:ids.nic,item_id:ids.vmA,name:'eth0',ip_address:'',zone_id:ids.zone,vlan_id:null,vrf_id:null}],
 '/api/business/categories':[{id:ids.category,name:'Демо: работа с персоналом'}],
 '/api/business/processes':[demoProcess],
 '/api/business/system-links':[
  {id:ids.portalLink,process_id:ids.process,system_id:ids.systemA,role:'primary'},
  {id:ids.directoryLink,process_id:ids.process,system_id:ids.systemB,role:'supporting'},
 ],
 '/api/business/process-passports':[demoPassport],
 ['/api/business/process-passports/'+ids.process]:demoPassport,
 '/api/views':[],
 '/api/knowledge/status':{configured:false},
 '/api/knowledge/links':[],
 '/api/knowledge/pages':[],
 '/api/incidents':[],
 '/api/data-attributes':[],
 '/api/flow-data-uses':[],
 '/api/network-assets':[],
 '/api/network-assets/locations':[],
}
export function publicDemoResponse(url:string):unknown{
 const pathname=url.split('?')[0]
 if(pathname==='/api/health')return {status:'ok'}
 // The network path endpoint returns an object, never an array. Demo paths
 // are intentionally unconfigured, but the drawer must remain usable.
 if(/^\/api\/flows\/[^/]+\/network-path$/.test(pathname))return {
   flow_id:pathname.split('/')[3],declared_only:true,hops:[]
 }
 // Synthetic maps have no mapped attributes, but still identify their owner.
 const flow=flows.find(item=>pathname==='/api/flows/'+item.id+'/data-map')
 if(flow)return {flow_id:flow.id,source_id:flow.source_id,target_id:flow.target_id,attributes:[]}
 if(pathname==='/api/network-paths/usage')return []
 if(pathname in data)return data[pathname]
 // Never fall through to the real API while browsing anonymously.
 return []
}
