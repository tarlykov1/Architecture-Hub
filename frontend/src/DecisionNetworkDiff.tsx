import {useState} from 'react'
import type {ExistingChange} from './DecisionExistingChanges'
import {readDeclaredPath,pathVerification,type DeclaredHop} from './declaredPath'

type Snapshot=ExistingChange['before']|null
type Side='before'|'after'
type Props={change:ExistingChange;names:Map<string,string>;hopNames:Map<string,string>;segmentNames:Map<string,string>}
const sides:Side[]=['before','after']
const sideLabels={before:'Было (снимок)',after:'Планируется'}
const segmentKinds:Record<string,string>={zone:'Зона',vlan:'VLAN',vrf:'VRF'}
const refKeys=[['zone_id','Зона'],['vlan_id','VLAN'],['vrf_id','VRF']] as const

function Reference({id,names}:{id:string|undefined;names:Map<string,string>}){
  if(!id)return <span className="networkDiffAbsent">Не задано</span>
  return <><strong>{names.get(id)||'Объект по ID'}</strong><code>{id}</code></>
}
function Mark({text}:{text:string}){return <span className="networkDiffMark">{text}</span>}

function Path({snapshot,other,side,names,hopNames}:{snapshot:Snapshot;other:Snapshot;side:Side;names:Map<string,string>;hopNames:Map<string,string>}){
  if(!snapshot)return <p>Путь отсутствует в плане</p>
  let rows:DeclaredHop[],compare:DeclaredHop[]
  try{
    if(!snapshot.hops||!other?.hops)throw new Error('Missing snapshot')
    rows=readDeclaredPath(snapshot.hops);compare=readDeclaredPath(other.hops)
    if([...rows,...compare].some(h=>!h||!h.id||!['asset','segment'].includes(h.kind)||!(h.verification in pathVerification)))throw new Error('Invalid hop')
  }catch{return <p role="status">Нет корректного снимка пути для схемы. Смотрите таблицу изменений.</p>}
  const endpoint=(key:'source'|'target',label:string)=>{
    const id=snapshot[key+'_id'],owner=snapshot[key+'_system_id']
    return <li className="networkDiffNode endpoint" data-role={key}>
      <span>{label}{(id!==other?.[key+'_id']||owner!==other?.[key+'_system_id'])&&<Mark text="Изменено"/>}</span>
      <Reference id={id} names={names}/>
      <small>ИС</small><Reference id={owner} names={names}/>
    </li>
  }
  return <ol className="networkDiffPath" aria-label="Последовательность заявленных узлов">
    {endpoint('source','Источник')}
    {rows.length===0&&<li className="networkDiffEmpty">Промежуточный путь не задан</li>}
    {rows.map((h,i)=>{
      const key=h.kind+':'+h.id
      const j=compare.findIndex(x=>x.kind===h.kind&&x.id===h.id),peer=compare[j]
      const marks:string[]=[]
      if(j<0)marks.push(side==='before'?'Исключён':'Добавлен')
      else{if(j!==i)marks.push('Позиция изменена');if(peer.notes!==h.notes||peer.verification!==h.verification)marks.push('Сведения изменены')}
      return <li key={key} className={'networkDiffNode'+(marks.length?' changed':'')} data-hop-id={h.id} data-hop-kind={h.kind}>
        <span>{i+1}. {h.kind==='asset'?'Оборудование':'Сегмент'}</span>
        <strong>{hopNames.get(key)||'Объект по ID'}</strong><code>{h.id}</code>
        <small>{pathVerification[h.verification]}</small>{h.notes&&<small>{h.notes}</small>}
        {marks.map(m=><Mark key={m} text={m}/>)}
      </li>
    })}
    {endpoint('target','Получатель')}
  </ol>
}

function Nic({snapshot,other,names,segmentNames,id}:{snapshot:Snapshot;other:Snapshot;names:Map<string,string>;segmentNames:Map<string,string>;id:string}){
  if(!snapshot)return <p className="networkDiffRemoved">Интерфейс планируется удалить</p>
  return <div className="networkDiffMembership">
    <div className="networkDiffNode"><span>Компонент</span><Reference id={snapshot.item_id} names={names}/></div>
    <div className="networkDiffNode"><span>Интерфейс</span><strong>{snapshot.name||'Без названия'}</strong><code>{id}</code>
      {other&&snapshot.name!==other.name&&<Mark text="Название изменено"/>}
      <small>IP / префикс: {snapshot.ip_address||'Не задано'}</small>
      {other&&snapshot.ip_address!==other.ip_address&&<Mark text="IP изменён"/>}
    </div>
    <ul aria-label="Независимые сетевые привязки">{refKeys.map(([key,label])=><li key={key} className="networkDiffNode">
      <span>{label}{other&&snapshot[key]!==other[key]&&<Mark text="Привязка изменена"/>}</span><Reference id={snapshot[key]} names={segmentNames}/>
    </li>)}</ul>
  </div>
}

function Segment({snapshot,other,id}:{snapshot:Snapshot;other:Snapshot;id:string}){
  if(!snapshot)return <p className="networkDiffRemoved">Сегмент планируется вывести из реестра</p>
  return <div className="networkDiffNode">
    <span>{segmentKinds[snapshot.kind]||snapshot.kind||'Сегмент'}</span><strong>{snapshot.name||'Без названия'}</strong><code>{id}</code>
    {other&&snapshot.name!==other.name&&<Mark text="Название изменено"/>}
    <small>{snapshot.description||'Без описания'}</small>
    {other&&snapshot.description!==other.description&&<Mark text="Описание изменено"/>}
  </div>
}

export function DecisionNetworkDiff({change,names,hopNames,segmentNames}:Props){
  const [expanded,setExpanded]=useState(false)
  if(!['flow_path','nic','new_nic','segment','new_segment'].includes(change.kind))return null
  const path=change.kind==='flow_path',nic=change.kind==='nic'||change.kind==='new_nic'
  return <details className="networkDiff" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>Схема: было / планируется</summary>
    {expanded&&<section aria-label="Визуальное сравнение сети">
      <p className="networkDiffNote">{path?'Заявленная последовательность, не измеренный маршрут.':nic?'Привязки интерфейса, не последовательность трафика.':'Состояние сегмента, без вывода о физическом трафике.'} Названия связанных объектов актуальные; снимок сравнивается по ID. Изменения не применены автоматически.</p>
      <div className="networkDiffColumns">{sides.map(side=>{
        const snapshot=side==='before'?(change.action==='create'?null:change.before):change.after
        const other=side==='before'?change.after:(change.action==='create'?null:change.before)
        return <section key={side} aria-label={sideLabels[side]} className={'networkDiffColumn '+side}>
          <h5>{sideLabels[side]}</h5>
          {side==='before'&&change.action==='create'?<p className="networkDiffAbsent">Новый объект, исходного снимка нет</p>:path?<Path snapshot={snapshot} other={other} side={side} names={names} hopNames={hopNames}/>:nic?<Nic snapshot={snapshot} other={other} names={names} segmentNames={segmentNames} id={change.id}/>:<Segment snapshot={snapshot} other={other} id={change.id}/>}
        </section>
      })}</div>
    </section>}
  </details>
}
