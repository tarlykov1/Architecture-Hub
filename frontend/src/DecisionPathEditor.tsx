import {useState} from 'react'
import {type DeclaredHop,type PathOption,pathVerification,readDeclaredPath,writeDeclaredPath} from './declaredPath'

export function DecisionPathEditor({value,options,onChange}:{value:string;options:PathOption[];onChange:(value:string)=>void}){
  const [next,setNext]=useState('')
  const rows=readDeclaredPath(value)
  const key=(h:Pick<DeclaredHop,'kind'|'id'>)=>h.kind+':'+h.id
  const available=options.filter(option=>!rows.some(h=>key(h)===key(option)))
  const update=(index:number,patch:Partial<DeclaredHop>)=>onChange(writeDeclaredPath(rows.map((h,i)=>i===index?{...h,...patch}:h)))
  const move=(index:number,delta:number)=>{
    const copy=[...rows],target=index+delta
    if(target<0||target>=copy.length)return
    ;[copy[index],copy[target]]=[copy[target],copy[index]]
    onChange(writeDeclaredPath(copy))
  }
  return <section className="decisionPathEditor" aria-label="Порядок заявленных сетевых узлов">
    <p>Порядок заявленных узлов от источника к получателю. Не является измеренным маршрутом трафика. Изменение конечных точек выполняется отдельно.</p>
    {rows.length===0&&<small>Путь не задан.</small>}
    {rows.map((h,index)=><div className="decisionPathHop" key={key(h)}>
      <strong>{index+1}. {options.find(o=>key(o)===key(h))?.name||h.id}</strong>
      <small>{h.kind==='asset'?'Оборудование':'Сегмент'} · {options.find(o=>key(o)===key(h))?.scope==='proposed'?'проект':'реестр'} · {h.id}</small>
      <div className="decisionExistingActions">
        <button type="button" aria-label={'Поднять узел '+(index+1)} disabled={index===0} onClick={()=>move(index,-1)}>↑</button>
        <button type="button" aria-label={'Опустить узел '+(index+1)} disabled={index===rows.length-1} onClick={()=>move(index,1)}>↓</button>
        <button type="button" aria-label={'Удалить узел '+(index+1)} onClick={()=>onChange(writeDeclaredPath(rows.filter((_,i)=>i!==index)))}>Удалить</button>
      </div>
      <label>Достоверность<select aria-label={'Достоверность узла '+(index+1)} value={h.verification} onChange={e=>update(index,{verification:e.target.value as DeclaredHop['verification']})}>{Object.entries(pathVerification).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
      <label>Примечание<textarea aria-label={'Примечание узла '+(index+1)} maxLength={2000} value={h.notes} onChange={e=>update(index,{notes:e.target.value})}/></label>
    </div>)}
    <label>Добавить узел<select aria-label="Сетевой узел для пути" value={next} onChange={e=>setNext(e.target.value)}>
      <option value="">Выберите доступный узел</option>
      {available.map(option=><option key={key(option)} value={key(option)}>{option.name} · {option.kind==='asset'?'оборудование':'сегмент'} · {option.scope==='proposed'?'проект':'реестр'}</option>)}
    </select></label>
    <button type="button" disabled={!available.some(o=>key(o)===next)||rows.length>=100} onClick={()=>{
      const option=available.find(o=>key(o)===next)
      if(option){onChange(writeDeclaredPath([...rows,{id:option.id,kind:option.kind,notes:'',verification:'draft'}]));setNext('')}
    }}>Добавить узел пути</button>
  </section>
}
