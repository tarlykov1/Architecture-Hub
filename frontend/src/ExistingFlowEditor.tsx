import {forwardRef,useImperativeHandle,useState} from 'react'
import {flowPortError} from './fieldValidation'

/** Technical attributes edited in the flow form. */
export type FlowValues = {
 name:string
 protocol:string
 port:string
 security:string
 data_description:string
 schedule:string
 verification:string
}

type Props={
 original:FlowValues
 current:FlowValues
 sourceName:string
 targetName:string
 staged:boolean
 onStage:(values:FlowValues)=>void
 onUndo:()=>void
 onClose:()=>void
}

export type ExistingFlowDraft = {
 isDirty:()=>boolean
 stage:()=>boolean
 discard:()=>void
}
const ExistingFlowEditor=forwardRef<ExistingFlowDraft,Props>(function ExistingFlowEditor(
 {original,current,sourceName,targetName,staged,onStage,onUndo,onClose},ref
){
 const [values,setValues]=useState<FlowValues>(current)
 const [invalid,setInvalid]=useState('')
 const set=(key:keyof FlowValues,value:string)=>{setValues(v=>({...v,[key]:value}));setInvalid('')}
 const nextValues=()=>({...values,name:values.name.trim()})
 const isDirty=()=>{const next=nextValues();return (Object.keys(next) as Array<keyof FlowValues>).some(k=>next[k]!==current[k])}
 const stage=()=>{
  const next=nextValues()
  if(!next.name){setInvalid('Название потока обязательно.');return false}
  const portError=flowPortError(next.port)
  if(portError){setInvalid(portError);return false}
  if(!isDirty()){setInvalid('Параметры не изменились.');return false}
  onStage(next)
  return true
 }
 useImperativeHandle(ref,()=>({isDirty,stage,discard:()=>{setValues(current);setInvalid('')}}))
 return <form className="boardExistingFlowEditor" aria-label="Редактирование существующего потока"
   data-workspace-draft={isDirty()} onSubmit={event=>{event.preventDefault();stage()}}>
  <div className="boardExistingFlowHeading"><div><strong>Параметры потока</strong><small>{sourceName} → {targetName}</small></div><button type="button" onClick={onClose} aria-label="Закрыть редактирование потока">✕</button></div>
  {staged&&<small className="boardExistingFlowStaged" role="status">Есть несохранённая правка</small>}
  <label>Название потока<input required maxLength={250} value={values.name} onChange={e=>set('name',e.target.value)}/></label>
  <div className="boardExistingFlowFields">
   <label>Протокол<input maxLength={80} value={values.protocol} placeholder="Не указан" onChange={e=>set('protocol',e.target.value)}/></label>
   <label>Порт<input maxLength={80} aria-invalid={Boolean(flowPortError(values.port))} value={values.port} placeholder="Не указан" onChange={e=>set('port',e.target.value)}/>{flowPortError(values.port)&&<small role="alert">{flowPortError(values.port)}</small>}</label>
  </div>
  <label>Защита<input maxLength={80} value={values.security} placeholder="unknown" onChange={e=>set('security',e.target.value)}/></label>
  <label>Описание данных<textarea maxLength={4000} rows={3} value={values.data_description} onChange={e=>set('data_description',e.target.value)}/></label>
  <label>Периодичность<input maxLength={160} value={values.schedule} placeholder="По событию / ежедневно" onChange={e=>set('schedule',e.target.value)}/></label>
  <label>Достоверность<select value={values.verification} onChange={e=>set('verification',e.target.value)}>
   <option value="draft">Черновик</option>
   <option value="assumed">Предположение</option>
   <option value="verified">Подтверждено</option>
  </select></label>
  {invalid&&<p role="alert" className="boardFlowValidation">{invalid}</p>}
  <div className="boardExistingFlowActions"><button type="submit">Добавить изменение в черновик</button>{staged&&<button type="button" onClick={()=>{setValues(original);onUndo()}}>Отменить правку потока</button>}</div>
 </form>
})
export default ExistingFlowEditor
