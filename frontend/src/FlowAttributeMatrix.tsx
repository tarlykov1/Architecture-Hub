import {useState} from 'react'
import {downloadMatrixCsv} from './matrixCsv'
import './businessProcessMatrix.css'

type Named={id:string;name:string}
type Attribute=Named&{code:string;sensitivity:string}
type Use={id:string;flow_id:string;attribute_id:string;process_id:string|null;consumer_system_id:string|null;verification:string}
type Props={
 flows:Named[];attributes:Attribute[];uses:Use[];systems:Named[];processes:Named[]
 statuses:Record<string,string>;sensitivityNames:Record<string,string>;onOpenFlow:(id:string)=>void
}
const normalized=(text:string)=>text.trim().toLocaleLowerCase('ru')
const byName=(a:Named,b:Named)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id)

export default function FlowAttributeMatrix({flows,attributes,uses,systems,processes,statuses,sensitivityNames,onOpenFlow}:Props){
 const [flowSearch,setFlowSearch]=useState('')
 const [attributeSearch,setAttributeSearch]=useState('')
 const query=normalized(attributeSearch)
 const byAttribute=new Map(attributes
  .filter(a=>normalized(a.name+' '+a.code).includes(query)).map(a=>[a.id,a]))
 const matching=flows.filter(flow=>normalized(flow.name).includes(normalized(flowSearch))).sort(byName)
 const flowIds=new Set(matching.map(flow=>flow.id))
 const systemNames=new Map(systems.map(system=>[system.id,system.name]))
 const processNames=new Map(processes.map(process=>[process.id,process.name]))
 const cells=new Map<string,Map<string,Use[]>>()
 const seenUseIds=new Set<string>()
 const usedAttributes=new Set<string>()
 for(const use of uses){
  if(seenUseIds.has(use.id)||!flowIds.has(use.flow_id)||!byAttribute.has(use.attribute_id))continue
  seenUseIds.add(use.id)
  usedAttributes.add(use.attribute_id)
  let row=cells.get(use.flow_id)
  if(!row){row=new Map();cells.set(use.flow_id,row)}
  const entries=row.get(use.attribute_id)
  if(entries)entries.push(use)
  else row.set(use.attribute_id,[use])
 }
 const cols=[...byAttribute.values()].filter(a=>usedAttributes.has(a.id)).sort(byName)
 const rows=query?matching.filter(flow=>cells.has(flow.id)):matching
 const verification=(use:Use)=>statuses[use.verification]||'Не указана'
 function download(){
  const data:Array<Array<string|number>>=[['ID потока','Поток','ID атрибута','Код','Атрибут','Классификация','ID привязки','Потребитель','Бизнес-процесс','Достоверность','Источник']]
  for(const flow of rows){
   for(const attr of cols){
    for(const use of cells.get(flow.id)?.get(attr.id)??[]){
     data.push([flow.id,flow.name,attr.id,attr.code,attr.name,sensitivityNames[attr.sensitivity]||attr.sensitivity,use.id,
      use.consumer_system_id?systemNames.get(use.consumer_system_id)||'Недоступен':'Не указан',
      use.process_id?processNames.get(use.process_id)||'Недоступен':'Не указан',
      verification(use),'Реестр привязок атрибутов'])
    }
   }
  }
  downloadMatrixCsv('architecture-hub-flow-attributes.csv',data)
 }

 return <section className="businessMatrix flowAttributeMatrix" aria-label="Матрица потоков и атрибутов">
  <div className="businessMatrixToolbar flowMatrixToolbar">
   <label className="flowMatrixFilter">Поиск по потоку
    <input type="search" aria-label="Поиск по потоку в матрице" placeholder="Название потока" value={flowSearch} onChange={e=>setFlowSearch(e.target.value)}/>
   </label>
   <label className="flowMatrixFilter">Поиск по атрибуту
    <input type="search" aria-label="Поиск по атрибуту в матрице" placeholder="Код или название атрибута" value={attributeSearch} onChange={e=>setAttributeSearch(e.target.value)}/>
   </label>
   <div className="flowMatrixActions">
    <span role="status">Потоки: {rows.length} · Атрибуты: {cols.length} · Привязки: {seenUseIds.size}</span>
    <div className="flowMatrixButtons">
     <button type="button" disabled={!flowSearch&&!attributeSearch} onClick={()=>{setFlowSearch('');setAttributeSearch('')}}>Сбросить фильтры</button>
     <button type="button" className="businessMatrixExport" disabled={!seenUseIds.size} onClick={download}>Скачать CSV</button>
    </div>
   </div>
  </div>
  <div className="businessMatrixScroll" role="region" aria-label="Таблица привязок потоков к атрибутам" tabIndex={0}>
   <table className="workspaceTable">
    <thead><tr><th scope="col">Поток</th>{cols.map(attr=><th scope="col" key={attr.id}>{attr.name}<br/><small>{attr.code}</small></th>)}</tr></thead>
    <tbody>{rows.map(flow=><tr key={flow.id}>
     <th scope="row"><button type="button" onClick={()=>onOpenFlow(flow.id)}>{flow.name}</button></th>
     {cols.map(attr=>{
      const entries=cells.get(flow.id)?.get(attr.id)??[]
      return <td key={attr.id} className={entries.length?'linked':undefined}>
       {entries.length?<>{entries.length}<br/><small>{[...new Set(entries.map(verification))].join(' · ')}</small></>:<span aria-label="Привязка не указана">·</span>}
      </td>
     })}
    </tr>)}</tbody>
   </table>
   {!rows.length?<p role="status">Потоки не найдены.</p>:!cols.length&&<p role="status">Для выбранных потоков нет сохранённых привязок.</p>}
  </div>
  <p className="businessMatrixNote">Источник: реестр привязок атрибутов. Ячейка показывает число сохранённых контекстов; CSV содержит по строке на привязку. Матрица не показывает значения данных и не подтверждает фактический состав трафика.</p>
 </section>
}
