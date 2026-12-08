import {useMemo,useState} from 'react'
import type {Passport} from './BusinessProcessPassport'
import './businessProcessMatrix.css'

type Item={id:string;name:string}
type Process=Item&{category_id:string}
type ProcessLink={id:string;process_id:string;system_id:string;role:string}
type Cell={link?:ProcessLink;steps:number}
type Props={
 processes:Process[];passports:Passport[];systems:Item[];flows:Item[]
 links:ProcessLink[];onOpen:(id:string)=>void
}

function csvCell(value:string|number){
 const text=String(value)
 // Keep labels and roles as text when the export is opened in a spreadsheet.
 const safe=/^(?:[\t\r\n]|\s*[=+@-])/u.test(text)?"'"+text:text
 return '"'+safe.replaceAll('"','""')+'"'
}

export default function BusinessProcessMatrix({processes,passports,systems,flows,links,onOpen}:Props){
 const [mode,setMode]=useState<'systems'|'flows'>('systems')
 const [search,setSearch]=useState('')
 const chosen=mode==='systems'?systems:flows
 const profiles=useMemo(()=>new Map(passports.map(p=>[p.process_id,p])),[passports])
 const query=search.trim().toLocaleLowerCase('ru')
 const rows=processes.filter(p=>!query||[p.name,profiles.get(p.id)?.owner||''].join(' ').toLocaleLowerCase('ru').includes(query))
 const members=useMemo(()=>{
  const available=new Set(chosen.map(item=>item.id))
  const result=new Map<string,Map<string,Cell>>(processes.map(process=>[process.id,new Map()]))
  if(mode==='systems')for(const link of links){
   if(available.has(link.system_id))result.get(link.process_id)?.set(link.system_id,{link,steps:0})
  }
  for(const [processId,cells] of result){
   for(const step of profiles.get(processId)?.steps||[]){
    const id=mode==='systems'?step.system_id:step.flow_id
    if(!id||!available.has(id))continue
    const cell=cells.get(id)??{steps:0}
    cell.steps++
    cells.set(id,cell)
   }
  }
  return result
 },[processes,profiles,links,chosen,mode])
 const used=new Set<string>()
 let marked=0
 for(const row of rows){
  const related=members.get(row.id)
  if(!related)continue
  for(const id of related.keys())used.add(id)
  marked+=related.size
 }
 const cols=chosen.filter(item=>used.has(item.id)).sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id))

 function downloadMatrix(){
  const lines:Array<Array<string|number>>=[
   ['ID БП','Бизнес-процесс','Тип объекта','ID объекта','Объект','Источник','ID связи реестра','Роль ИС','Шагов БП со ссылкой']
  ]
  for(const process of rows){
   const cells=members.get(process.id)
   if(!cells?.size){lines.push([process.id,process.name,'','','','Нет указанных связей','','',0]);continue}
   for(const item of cols){
    const cell=cells.get(item.id)
    if(!cell)continue
    lines.push([process.id,process.name,mode==='systems'?'ИС':'Поток',item.id,item.name,
     cell.link?(cell.steps?'Реестр и шаги БП':'Реестр'):'Шаги БП',cell.link?.id??'',cell.link?.role??'',cell.steps])
   }
  }
  const csv='\uFEFF'+lines.map(line=>line.map(csvCell).join(';')).join('\r\n')+'\r\n'
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  const link=document.createElement('a')
  link.href=url
  link.download=mode==='systems'?'architecture-hub-process-systems.csv':'architecture-hub-process-flows.csv'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
 }

 return <section className="businessMatrix" aria-label="Матрица бизнес-процессов">
  <div className="businessMatrixToolbar">
   <div role="group" aria-label="Тип матрицы БП">
    <button type="button" aria-pressed={mode==='systems'} onClick={()=>setMode('systems')}>БП × ИС</button>
    <button type="button" aria-pressed={mode==='flows'} onClick={()=>setMode('flows')}>БП × Потоки</button>
   </div>
   <input aria-label="Поиск процесса в матрице" placeholder="Поиск БП или владельца" value={search} onChange={e=>setSearch(e.target.value)}/>
   <span>{rows.length} БП · {cols.length} объектов · {marked} отметок</span>
   <button type="button" className="businessMatrixExport" disabled={!rows.length} onClick={downloadMatrix}>Скачать CSV</button>
  </div>
  <div className="businessMatrixScroll" role="region" aria-label="Таблица зависимостей БП" tabIndex={0}>
   <table className="workspaceTable">
    <thead><tr><th scope="col">Бизнес-процесс</th><th scope="col">Шаги</th><th scope="col">Владелец</th>{cols.map(item=><th scope="col" key={item.id} title={item.name}>{item.name}</th>)}</tr></thead>
    <tbody>{rows.map(process=>{
      const profile=profiles.get(process.id),related=members.get(process.id)
      return <tr key={process.id}>
       <th scope="row"><button type="button" onClick={()=>onOpen(process.id)}>{process.name}</button></th>
       <td>{profile?.steps.length||0}</td>
       <td>{profile?.owner||<span className="businessMatrixGap">Не указан</span>}</td>
       {cols.map(item=>{
        const cell=related?.get(item.id)
        const label=cell?.link?cell.link.role.trim()||'Роль не указана':'В шагах БП'
        const source=cell?.link?(cell.steps?'Реестр и шаги БП':'Реестр'):'Шаги БП'
        return <td key={item.id} className={cell?.link?'linked':cell?'stepLinked':''}>
         {cell?<button type="button" aria-label={'Открыть БП '+process.name+' для объекта '+item.name}
          title={source+': '+label} aria-description={source+': '+label} onClick={()=>onOpen(process.id)}><span>{label}</span><small>{source}{cell.steps?' · '+cell.steps:''}</small></button>:<span aria-label="Связь не указана">·</span>}
        </td>
       })}
      </tr>
    })}</tbody>
   </table>
   {rows.length===0&&<p role="status">Нет процессов по текущему фильтру.</p>}
  </div>
  <p className="businessMatrixNote">Роль ИС берётся только из связи в реестре. «В шагах БП» означает, что объект указан в паспорте процесса. Пустая ячейка не доказывает отсутствия фактического взаимодействия.</p>
 </section>
}
