import {useMemo,useState} from 'react'
import {downloadMatrixCsv} from './matrixCsv'
import './businessProcessMatrix.css'

type Named={id:string;name:string}
type Vm=Named&{system_id:string;kind:string}
type Segment=Named&{kind:string}
type Interface=Named&{item_id:string;zone_id:string|null;vrf_id:string|null;vlan_id:string|null}
type Props={items:Vm[];systems:Named[];interfaces:Interface[];segments:Segment[]}
const labels={zone:'Зона',vrf:'VRF',vlan:'VLAN'} as const
const memberships=[['zone','zone_id'],['vrf','vrf_id'],['vlan','vlan_id']] as const
const byName=(a:Named,b:Named)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id)

export default function VmNetworkMatrix({items,systems,interfaces,segments}:Props){
 const [search,setSearch]=useState('')
 const systemsById=useMemo(()=>new Map(systems.map(system=>[system.id,system])),[systems])
 const query=search.trim().toLocaleLowerCase('ru')
 const rows=items.filter(vm=>vm.kind==='vm'&&(!query||
  [vm.name,systemsById.get(vm.system_id)?.name].join(' ').toLocaleLowerCase('ru').includes(query))).sort(byName)
 const rowIds=new Set(rows.map(vm=>vm.id))
 const byId=new Map(segments.map(segment=>[segment.id,segment]))
 const pairs=new Map<string,Map<string,Interface[]>>()
 const used=new Set<string>()
 let count=0
 for(const nic of interfaces){
  if(!rowIds.has(nic.item_id))continue
  for(const [kind,field] of memberships){
   const id=nic[field]
   if(!id||byId.get(id)?.kind!==kind)continue
   let networks=pairs.get(nic.item_id)
   if(!networks){networks=new Map();pairs.set(nic.item_id,networks)}
   let linked=networks.get(id)
   if(!linked){linked=[];networks.set(id,linked);count++}
   linked.push(nic)
   used.add(id)
  }
 }
 const cols=segments.filter(segment=>used.has(segment.id)).sort((a,b)=>
  memberships.findIndex(([kind])=>kind===a.kind)-memberships.findIndex(([kind])=>kind===b.kind)||byName(a,b))
 const sortedNics=(vm:string,segment:string)=>(pairs.get(vm)?.get(segment)??[]).slice().sort(byName)
 const labelOf=(segment:Segment)=>labels[segment.kind as keyof typeof labels]

 function download(){
  const values:Array<Array<string|number>>=[['ID ВМ','Виртуальная машина','ID ИС','ИС','ID сети','Тип сети','Сеть','ID интерфейса','Интерфейс','Источник']]
  for(const vm of rows){
   const system=systemsById.get(vm.system_id)
   const prefix=[vm.id,vm.name,system?.id??'',system?.name??'']
   if(!pairs.has(vm.id)){values.push([...prefix,'','','','','','Нет указанных привязок в текущем фильтре']);continue}
   for(const segment of cols)for(const nic of sortedNics(vm.id,segment.id)){
    values.push([...prefix,segment.id,labelOf(segment),segment.name,nic.id,nic.name,'Сетевой интерфейс'])
   }
  }
  downloadMatrixCsv('architecture-hub-vm-networks.csv',values)
 }

 return <section className="businessMatrix vmNetworkMatrix" aria-label="Матрица ВМ × сети">
  <div className="businessMatrixToolbar">
   <input aria-label="Поиск ВМ или ИС" placeholder="Поиск по ВМ или ИС" value={search} onChange={e=>setSearch(e.target.value)}/>
   <span>ВМ: {rows.length} · Сети: {cols.length} · Привязки ВМ к сетям: {count}</span>
   <button className="businessMatrixExport" type="button" disabled={!rows.length} onClick={download}>Скачать CSV</button>
  </div>
  <div className="businessMatrixScroll" role="region" aria-label="Таблица привязок ВМ к сетям" tabIndex={0}>
   <table className="workspaceTable">
    <thead><tr><th scope="col">Виртуальная машина</th><th scope="col">ИС</th>{cols.map(segment=>
     <th scope="col" key={segment.id}><small>{labelOf(segment)}</small><br/>{segment.name}</th>)}</tr></thead>
    <tbody>{rows.map(vm=><tr key={vm.id}>
     <th scope="row">{vm.name}</th><td>{systemsById.get(vm.system_id)?.name||'—'}</td>
     {cols.map(segment=>{
      const nics=sortedNics(vm.id,segment.id)
      return <td key={segment.id} className={nics.length?'linked':undefined}>
       {nics.length?nics.map(nic=><div key={nic.id}>{nic.name}</div>):<span aria-label="Привязка не указана">·</span>}
      </td>
     })}
    </tr>)}</tbody>
   </table>
   {!rows.length?<p role="status">ВМ не найдены.</p>:!cols.length&&<p role="status">Нет указанных сетевых привязок для текущих фильтров.</p>}
  </div>
  <p className="businessMatrixNote">Источник: сохранённые сетевые интерфейсы. Размещение ВМ на схеме и маршруты потоков не считаются сетевыми привязками. Пустая ячейка не подтверждает отсутствие сетевого доступа.</p>
 </section>
}
