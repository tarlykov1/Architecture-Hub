import React from 'react'
import './technologySourceClaims.css'

type Claim={field:'version'|'reachable';value:string|boolean;source_id:string;source_name:string;observation_id:string;observed_at:string;active:boolean;fresh:boolean}
export type SourceClaims={claims:Claim[];version_disagreement:boolean;reachability_disagreement:boolean;passport_disagreement:boolean}
export default function TechnologySourceClaims({data}:{data:SourceClaims|undefined}){
 if(!data)return null
 if(!data.claims.length)return <small>Нет заявлений источников для сверки.</small>
 return <div className="technologyClaims">
  {data.version_disagreement&&<strong className="technologyClaimsWarning">Источники сообщают разные версии</strong>}
  {data.passport_disagreement&&<strong className="technologyClaimsWarning">Версия в паспорте расходится с данными источников</strong>}
  {data.reachability_disagreement&&<strong className="technologyClaimsWarning">Источники сообщают разную доступность</strong>}
  <details>
   <summary>Сведения источников ({data.claims.length})</summary>
   <p>Последнее непустое значение каждого источника по каждому полю. Расхождения выделены для действующих связей с наблюдениями за 7 дней. Это сведения мониторинга, не подтверждение состояния системой Hub.</p>
   <ul>{data.claims.map(claim=><li key={claim.field+':'+claim.observation_id}>
    <strong>{claim.source_name||'Неизвестный источник'}</strong>
    <span>{claim.field==='version'?'Версия: '+claim.value:claim.value?'Доступна по данным источника':'Недоступна по данным источника'}</span>
    <small>{new Date(claim.observed_at).toLocaleString('ru-RU',{timeZone:'UTC'})} UTC{!claim.fresh?' · Старше 7 дней / недостоверная дата':''}{!claim.active?' · Источник неактивен или связь отозвана':''}</small>
   </li>)}</ul>
  </details>
 </div>
}
