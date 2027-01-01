import {useState} from 'react'

type Snapshot=Record<string,string|null|undefined>
type Kind='system'|'vm'|'flow'|'business_link'|'new_business_link'|'new_system'
type Change={kind:string;id:string;action:'create'|'update'|'remove';before:Snapshot;after:Snapshot|null}
type Props={change:Change;names:Map<string,string>;systems:Map<string,string>}
const kinds:Record<Kind,string>={system:'Информационная система',new_system:'Проектируемая ИС',vm:'Компонент',flow:'Поток',business_link:'Связь ИС с БП',new_business_link:'Новая связь ИС с БП'}
const components:Record<string,string>={vm:'ВМ',server:'Сервер',host:'Хост',application:'Приложение',service:'Сервис',database:'База данных',queue:'Очередь'}
const verification:Record<string,string>={draft:'Черновик',assumed:'Предполагается',verified:'Подтверждено'}

function Field({label,value,changed=false}:{label:string;value:string|null|undefined;changed?:boolean}){
  return <div className="architectureDiffField"><span>{label}{changed&&<span className="networkDiffMark">Изменено</span>}</span><strong>{value||'Не задано'}</strong></div>
}
function Ref({label,id,names,changed=false,recordedName}:{label:string;id:string|null|undefined;names?:Map<string,string>;changed?:boolean;recordedName?:string|null}){
  return <div className={'networkDiffNode'+(changed?' changed':'')}><span>{label}{changed&&<span className="networkDiffMark">Изменено</span>}</span>
    {id?<><strong>{recordedName||names?.get(id)||'Объект по ID'}</strong><code>{id}</code></>:<small>Не задано</small>}
  </div>
}

function SnapshotCard({change,snapshot,other,names,systems}:{change:Change;snapshot:Snapshot;other:Snapshot|null;names:Map<string,string>;systems:Map<string,string>}){
  const changed=(key:string)=>!!other&&(snapshot[key]||'')!==(other[key]||'')
  const field=(key:string,label:string,labels?:Record<string,string>)=><Field key={key} label={label} value={snapshot[key]&&(labels?.[snapshot[key]!]||snapshot[key])} changed={changed(key)}/>
  const kind=change.kind as Kind
  if(kind==='business_link'||kind==='new_business_link')return <div className="architectureDiffRelation">
    {kind==='business_link'&&<Ref label="ID существующей связи" id={change.id}/>}
    <Ref label="Бизнес-процесс (снимок)" id={snapshot.process_id} recordedName={snapshot.name} changed={changed('process_id')||changed('name')}/>
    <div className="networkDiffNode">{field('role','Роль ИС в процессе')}</div>
    <Ref label="Информационная система" id={snapshot.system_id} names={systems} changed={changed('system_id')}/>
  </div>
  if(kind==='flow')return <ol className="networkDiffPath" aria-label="Направление потока">
    <li><Ref label="Источник" id={snapshot.source_id} names={names} changed={changed('source_id')}/></li>
    <li className="networkDiffNode"><span>Поток</span><code>{change.id}</code>{field('name','Название')}{field('protocol','Протокол')}{field('port','Порт')}{field('security','Защита')}{field('data_description','Состав данных')}{field('schedule','Периодичность')}{field('verification','Достоверность',verification)}
      {'source_handle' in snapshot&&field('source_handle','Точка источника')}{'target_handle' in snapshot&&field('target_handle','Точка получателя')}
    </li>
    <li><Ref label="Получатель" id={snapshot.target_id} names={names} changed={changed('target_id')}/></li>
  </ol>
  return <div className="architectureDiffRelation"><div className="networkDiffNode"><span>{kinds[kind]}</span><code>{change.id}</code>{field('name','Название')}{kind==='vm'&&field('kind','Тип',components)}{kind==='vm'&&field('environment','Среда')}{field('description','Описание')}</div>
    {kind==='vm'&&'system_id' in snapshot&&<Ref label="Размещение в ИС" id={snapshot.system_id} names={systems}/>}
    {kind==='vm'&&'parent_id' in snapshot&&<Ref label="Родительский компонент" id={snapshot.parent_id} names={names}/>}
  </div>
}

/** Only persisted snapshots; no route, existence or implementation is inferred from names. */
export function DecisionArchitectureDiff({change,names,systems}:Props){
  const [expanded,setExpanded]=useState(false)
  if(!Object.prototype.hasOwnProperty.call(kinds,change.kind))return null
  return <details className="networkDiff architectureDiff" data-diff-kind={change.kind} data-diff-id={change.id} onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>Схема: было / планируется</summary>
    {expanded&&<section aria-label="Визуальное сравнение архитектуры">
      <p className="networkDiffNote">Сохранённые снимки проекта. Названия объектов по ссылкам актуальные; сравнение выполняется по ID. Изменения не применены автоматически.{change.kind==='flow'?' Направление показывает концы потока, не физический маршрут.':''}</p>
      <div className="networkDiffColumns">
        <section aria-label="Было (снимок)" className="networkDiffColumn before"><h5>Было (снимок)</h5>{change.action==='create'?<p className="networkDiffAbsent">Новый объект или связь, исходного снимка нет</p>:<SnapshotCard change={change} snapshot={change.before} other={change.after} names={names} systems={systems}/>}</section>
        <section aria-label="Планируется" className="networkDiffColumn after"><h5>Планируется</h5>{change.action==='remove'?<p className="networkDiffRemoved">Объект планируется удалить</p>:change.after?<SnapshotCard change={change} snapshot={change.after} other={change.action==='create'?null:change.before} names={names} systems={systems}/>:<p role="status">Нет сохранённого снимка плана</p>}</section>
      </div>
    </section>}
  </details>
}
