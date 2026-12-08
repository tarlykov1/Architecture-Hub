import {useState} from 'react'
import {changeFieldLabels,changeKindLabels,type ExistingKind} from './DecisionExistingChanges'

type Result='matches'|'unchanged'|'differs'|'missing'|'absent'|'present'|'missing_link'|'ambiguous_link'
type Row={
  kind:ExistingKind
  id:string
  name:string
  action:'update'|'remove'|'create'
  result:Result
  fields:Array<{key:string;before:string|null;planned:string;actual:string|null}>
}
type Reconciliation={revision:number;checks:Row[]}
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>
const outcomes:Record<Result,string>={
  matches:'Совпадает с планом',
  unchanged:'Осталось как до изменений',
  differs:'Отличается от плана',
  missing:'Объекта нет в реестре',
  absent:'Объекта нет в реестре, как в плане',
  present:'Объект всё ещё есть в реестре',
  missing_link:'Связи нет в реестре',
  ambiguous_link:'В реестре несколько связей для этой пары',
}
const value=(v:string|null)=>v===null?'Нет объекта':v||'Пусто'

export function DecisionReconciliation({id,revision,request}:{id:string;revision:number;request:Request}){
  const [report,setReport]=useState<Reconciliation|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function check(){
    setBusy(true);setError('');setReport(null)
    try{
      const data=await request<Reconciliation>('/api/technical-decisions/'+id+'/reconciliation',{cache:'no-store'})
      if(data.revision!==revision){setError('Версия решения изменилась. Откройте карточку заново.');return}
      setReport(data)
    }catch{setError('Не удалось сверить данные. Попробуйте ещё раз.')}
    finally{setBusy(false)}
  }
  return <section className="decisionExistingChanges decisionReconciliation" aria-label="Сверка с реестром">
    <div className="workspaceActionBar">
      <h4>Сверка с реестром</h4>
      <button type="button" disabled={busy} onClick={()=>void check()}>{report?'Обновить сверку':'Сверить с реестром'}</button>
    </div>
    <p>Проверяются запланированные поля существующих объектов и новые связи ИС с бизнес-процессами. Новые ВМ и потоки не сравниваются. Сверка не меняет реестр и не подтверждает внедрение.</p>
    {busy&&<p role="status">Сверяю с реестром…</p>}
    {error&&<p role="alert">{error}</p>}
    {report&&!report.checks.length&&<p role="status">Нет доступных изменений для сверки.</p>}
    {report?.checks.map(row=><article key={row.kind+':'+row.id} className="decisionExistingCard">
      <header><span>{changeKindLabels[row.kind]} · {row.action==='create'?'Планируется создание':row.action==='remove'?'Планируется удаление':'Планируется изменение'}</span><strong>{row.name}</strong></header>
      <p>{outcomes[row.result]}</p>
      {!!row.fields.length&&<table>
        <thead><tr><th>Поле</th><th>Было</th><th>План</th><th>Сейчас в реестре</th></tr></thead>
        <tbody>{row.fields.map(field=><tr key={field.key}>
          <th scope="row">{changeFieldLabels[field.key]||field.key}</th>
          <td>{row.action==='create'?'Связи не было':value(field.before)}</td><td>{value(field.planned)}</td><td>{row.result==='ambiguous_link'?'Неоднозначно':row.result==='missing_link'?'Нет связи':value(field.actual)}</td>
        </tr>)}</tbody>
      </table>}
    </article>)}
  </section>
}
