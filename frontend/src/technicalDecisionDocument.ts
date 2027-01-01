import {declaredPathText} from './declaredPath'
/** Snapshot of an Architecture Hub decision for offline review.
 * A generated document is not itself a registered infrastructure change.
 */
type DocumentReview = {
  service: string
  verdict: string
  actor_name?: string
  actor?: string
  note?: string
  revision?: number
  created_at?: string
}
export type DecisionDocument={
  id:string
  title:string
  description:string
  revision:number
  status:string
  base_changed:boolean
  registry_scope_limited?:boolean
  required_services:string[]
  approvals?: DocumentReview[]
  review_history?: DocumentReview[]
  author?: string
  author_name?: string
  updated_at?: string
  proposed_vms:Array<{id:string;name:string;kind:string;system_id?:string;parent_id?:string|null;x:number;y:number;description?:string;environment?:string}>
  existing_changes?:Array<{
    id:string;kind:'system'|'vm'|'flow'|'segment'|'business_link'|'new_business_link'|'new_system'|'new_segment'|'new_nic'|'nic'|'flow_path';action:'update'|'remove'|'create'
    fields:Record<string,string>;before:Record<string,string>;after:Record<string,string>|null;impacts?:string[]
  }>
  proposed_flows:Array<{
    id:string;name:string;source_id:string;target_id:string;protocol?:string;port?:string
    data_description?:string;security?:string;schedule?:string;verification?:string
  }>
  comments?:Array<{actor_name?:string;actor?:string;anchor_kind?:string;anchor_id?:string;created_at?:string;body:string}>
}
const serviceNames:Record<string,string>={architect:'Архитектура',engineer:'Инфраструктура',security:'Информационная безопасность',business_owner:'Владелец бизнес-процесса'}
const statuses:Record<string,string>={draft:'Черновик',in_review:'На согласовании',changes_requested:'На доработке',approved:'Согласовано',published:'Опубликовано'}
const value=(text?:string)=>text?.trim()||'Не указано'
const cell=(text:string)=>text.replace(/\|/g,'\\|').replace(/[\r\n]+/g,' ')
export function buildTechnicalDecisionMarkdown(decision:DecisionDocument,systemName:string,components:ReadonlyArray<{id:string;name:string}>):string{
  const names=new Map(components.map(item=>[item.id,item.name]))
  for(const vm of decision.proposed_vms)names.set(vm.id,vm.name)
  const projectedSystems=new Map((decision.existing_changes||[]).filter(change=>change.kind==='new_system').map(change=>[change.id,change.after?.name||change.id]))
  const rows=[
    '# '+decision.title,
    '',
    '- Идентификатор: `'+decision.id+'`',
    '- Система: '+value(systemName),
    '- Версия: '+decision.revision,
    '- Автор: '+value(decision.author_name||decision.author),
    '- Последнее изменение: '+value(decision.updated_at),
    '- Статус: '+(statuses[decision.status]||decision.status),
    '- Проверка исходной архитектуры: '+(decision.base_changed?'Обнаружены изменения, требуется повторная проверка':'Расхождения не обнаружены на момент формирования'),
    ...(decision.registry_scope_limited?['- Область: изменения действующего реестра и связанные замечания только в пределах прав читателя; это не полный список.']:[]),
    '',
    '## Назначение',
    '',
    value(decision.description),
    '',
    '## Проектируемые ВМ и серверы'+(decision.proposed_vms.some(item=>!['vm','server','host'].includes(item.kind))?' и их компоненты':''),
    '',
    '| Объект | Тип | Среда | Описание | Положение на схеме | Размещение | ИС |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]
  for(const vm of decision.proposed_vms)rows.push(
    '| '+cell(vm.name)+' | '+cell(vm.kind)+' | '+cell(value(vm.environment))+' | '+cell(value(vm.description))+
    ' | '+Math.round(vm.x)+', '+Math.round(vm.y)+' | '+cell(vm.parent_id?(names.get(vm.parent_id)||vm.parent_id):'—')+' | '+cell(vm.system_id&&projectedSystems.has(vm.system_id)?projectedSystems.get(vm.system_id)+' (проектная, '+vm.system_id+')':systemName||'—')+' |'
  )
  if(!decision.proposed_vms.length)rows.push('| Нет проектируемых объектов | — | — | — | — | — | — |')
  rows.push('','## Проектируемые потоки','','| Поток | Источник → получатель | Протокол / порт | Данные | Защита | Периодичность | Достоверность |',
    '| --- | --- | --- | --- | --- | --- | --- |')
  for(const flow of decision.proposed_flows)rows.push(
    '| '+cell(flow.name)+' | '+cell(value(names.get(flow.source_id))+' → '+value(names.get(flow.target_id)))+
    ' | '+cell([flow.protocol,flow.port].filter(Boolean).join(':')||'Не указано')+
    ' | '+cell(value(flow.data_description))+' | '+cell(value(flow.security))+
    ' | '+cell(value(flow.schedule))+' | '+cell(value(flow.verification))+' |'
  )
  if(!decision.proposed_flows.length)rows.push('| Нет проектируемых потоков | — | — | — | — | — | — |')
  rows.push('','## Изменение действующей архитектуры','','| Объект | Действие | Параметр | Было | Планируется |',
    '| --- | --- | --- | --- | --- |')
  for(const change of decision.existing_changes||[]){
    const state=change.action==='create'?'Запланировано создание':change.action==='remove'?'Запланировано удаление':'Изменение'
    const keys=change.action==='remove'?Object.keys(change.before):Object.keys(change.fields)
    if(change.kind==='flow_path')for(const key of ['source_id','target_id','source_system_id','target_system_id'])if(change.before[key]!==change.after?.[key])keys.push(key)
    for(const key of keys)rows.push(
      '| '+(change.kind==='new_system'?'Проектируемая ИС · ':change.kind==='new_segment'?'Проектируемый сегмент · ':change.kind==='new_nic'?'Проектируемый сетевой интерфейс · ':change.kind==='nic'?'Сетевой интерфейс · ':change.kind==='flow_path'?'Заявленный сетевой путь (не измеренный маршрут) · ':change.kind==='system'?'ИС · ':change.kind==='segment'?'Сетевой сегмент · ':(change.kind==='business_link'||change.kind==='new_business_link')?'Связь ИС с БП · ':'')+cell(change.before.name||change.after?.name||change.id)+' (`'+change.id+'`)'+(change.kind==='nic'?' · компонент `'+change.before.item_id+'`':'')+' | '+
      state+' | '+cell(key==='hops'?'Порядок узлов':change.kind==='flow_path'&&key==='source_id'?'Источник':change.kind==='flow_path'&&key==='target_id'?'Получатель':change.kind==='flow_path'&&key==='source_system_id'?'ИС источника':change.kind==='flow_path'&&key==='target_system_id'?'ИС получателя':change.kind==='segment'&&key==='description'?'Описание':(change.kind==='business_link'||change.kind==='new_business_link')&&key==='role'?'Роль ИС в процессе':key)+' | '+cell(key==='hops'?declaredPathText(change.before[key]):change.before[key]||'—')+
      ' | '+cell(key==='hops'?declaredPathText(change.after?.[key]):change.after?.[key]||'—')+' |'
    )
  }
  if(!decision.existing_changes?.length)rows.push(decision.registry_scope_limited?'| В доступной области изменений нет | — | — | — | — |':'| Изменения действующих объектов не запланированы | — | — | — | — |')
  rows.push('','### Зависимости затронутых объектов','')
  const affected=[...new Set((decision.existing_changes||[]).flatMap(item=>item.impacts||[]))].sort()
  if(affected.length)for(const dependency of affected)rows.push('- '+dependency)
  else rows.push(decision.registry_scope_limited?'В доступной области зависимости не обнаружены; полный реестр не проверен.':'Связи с бизнес-процессами и сценариями обмена в реестре не обнаружены.')
  rows.push('','## Маршрут согласования','','| Служба | Решение | Сотрудник | Замечание |',
    '| --- | --- | --- | --- |')
  for(const service of decision.required_services){
    const review=decision.approvals?.find(item=>item.service===service)
    rows.push('| '+cell(serviceNames[service]||service)+' | '+
      cell(review?.verdict==='approved'?'Согласовано':review?.verdict==='changes_requested'?'На доработку':decision.status==='in_review'?'На рассмотрении':'Не отправлено')+
      ' | '+cell(value(review?.actor_name||review?.actor))+' | '+cell(value(review?.note))+' |')
  }
  if (decision.review_history?.length) {
    rows.push('', '## История согласований', '',
      '| Версия | Служба | Решение | Сотрудник | Дата | Замечание |',
      '| --- | --- | --- | --- | --- | --- |')
    for (const vote of decision.review_history) {
      const verdict = vote.verdict === 'approved' ? 'Согласовано' :
        vote.verdict === 'changes_requested' ? 'На доработку' : vote.verdict
      const fields = [String(vote.revision ?? '—'), serviceNames[vote.service] || vote.service,
        verdict, value(vote.actor_name || vote.actor), value(vote.created_at), vote.note || '—']
      rows.push('| ' + fields.map(cell).join(' | ') + ' |')
    }
  }
  rows.push('', '## Замечания', '')
  if (!decision.comments?.length) rows.push('Замечаний нет.')
  else {
    const anchors = new Map<string, string>()
    for (const vm of decision.proposed_vms) anchors.set('vm:'+vm.id, vm.name)
    for (const flow of decision.proposed_flows) anchors.set('flow:'+flow.id, flow.name)
    for (const change of decision.existing_changes || []) anchors.set(change.kind+':'+change.id, change.before.name||change.after?.name||change.id)
    rows.push('| Объект | Автор | Дата | Замечание |', '| --- | --- | --- | --- |')
    for (const comment of decision.comments) {
      let target = 'Техническое решение'
      if (comment.anchor_kind === 'vm' || comment.anchor_kind === 'flow' || comment.anchor_kind === 'system' || comment.anchor_kind === 'segment' || comment.anchor_kind === 'business_link' || comment.anchor_kind === 'new_system' || comment.anchor_kind === 'new_segment' || comment.anchor_kind === 'new_nic' || comment.anchor_kind === 'nic') {
        const kind = comment.anchor_kind === 'vm' ? 'ВМ' : comment.anchor_kind === 'flow' ? 'Поток' : comment.anchor_kind === 'new_segment' ? 'Проектируемый сегмент' : comment.anchor_kind === 'new_nic' ? 'Проектируемый сетевой интерфейс' : comment.anchor_kind === 'nic' ? 'Сетевой интерфейс' : comment.anchor_kind === 'new_system' ? 'Проектируемая ИС' : comment.anchor_kind === 'segment' ? 'Сегмент' : comment.anchor_kind === 'business_link' ? 'Связь ИС с БП' : 'ИС'
        const name = anchors.get(comment.anchor_kind+':'+comment.anchor_id)
        target = [kind, name, comment.anchor_id].filter(Boolean).join(' · ')
      }
      const fields = [target, value(comment.actor_name || comment.actor), value(comment.created_at), comment.body]
      rows.push('| ' + fields.map(cell).join(' | ') + ' |')
    }
  }
  rows.push('','---','', '*Автоматическая выгрузка из Architecture Hub, версия '+decision.revision+'. Не подтверждает фактическое внедрение инфраструктурных изменений.*','')
  return rows.join('\n')
}
