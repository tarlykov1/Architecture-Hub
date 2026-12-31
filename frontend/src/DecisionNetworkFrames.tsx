import type {NodeProps,Node} from '@xyflow/react'
import type {ExistingChange,ProjectNetworkGeometry} from './DecisionExistingChanges'

export const frameId=(id:string)=>'network:proposal:'+id
export const isFrame=(id:string)=>id.startsWith('network:proposal:')
export const segmentId=(id:string)=>id.slice('network:proposal:'.length)
export const segmentLabel=(kind:string|undefined)=>kind==='zone'?'Зона':kind==='vrf'?'VRF':'VLAN'
export function plannedNetworkGeometry(changes:ExistingChange[]){
  return [...changes].filter(c=>c.kind==='new_segment').sort((a,b)=>a.id.localeCompare(b.id)).map((change,index)=>({
    change,geometry:change.geometry??{x:950,y:index*220,width:320,height:190},
  }))
}
const color={zone:'#377c6d',vrf:'#6154a9',vlan:'#376b9d'}
export type FrameFields=Record<keyof ProjectNetworkGeometry,string>
export const frameFields=(g:ProjectNetworkGeometry):FrameFields=>({x:String(g.x),y:String(g.y),width:String(g.width),height:String(g.height)})
const fields=[['x','X',-100000,100000],['y','Y',-100000,100000],['width','Ширина',140,10000],['height','Высота',90,10000]] as const
export function parseFrameFields(value:FrameFields):ProjectNetworkGeometry|null{
  const result={} as ProjectNetworkGeometry
  for(const [key,,min,max] of fields){
    const n=Number(value[key])
    if(!value[key].trim()||!Number.isFinite(n)||n<min||n>max)return null
    result[key]=n
  }
  return result
}
function NetworkFrame({data}:NodeProps){
  const props=data as {name:string;kind:string;count?:number;onOpen:()=>void}
  return <div className="decisionNetworkFrame" data-kind={props.kind}>
    <div className="decisionNetworkHeader">
      <span>{segmentLabel(props.kind)} · проект</span>
      <button type="button" className="nodrag" aria-label={'Открыть сетевой сегмент '+props.name} onClick={e=>{e.stopPropagation();props.onOpen()}}>{props.name}</button>
      {props.count!==undefined&&<small>NIC: {props.count}</small>}
    </div>
  </div>
}
export const networkFrameNodes={decisionNetwork:NetworkFrame}
export function frameNode(change:ExistingChange,geometry:ProjectNetworkGeometry,position:{x:number;y:number},editable:boolean,count:number|undefined,onOpen:()=>void):Node{
  const kind=change.after?.kind as keyof typeof color
  const name=change.after?.name||'Сегмент'
  return {id:frameId(change.id),type:'decisionNetwork',position,draggable:editable,dragHandle:'.decisionNetworkHeader',
    selectable:false,connectable:false,focusable:false,zIndex:0,ariaLabel:segmentLabel(kind)+' '+name+' (проект)',
    data:{name,kind,count,onOpen},style:{width:geometry.width,height:geometry.height,pointerEvents:'none',color:color[kind]||color.zone}}
}
export function NetworkGeometryForm({value,onChange,onSave,onReset,busy,dirty}:{value:FrameFields;onChange:(v:FrameFields)=>void;onSave:(v:ProjectNetworkGeometry)=>void;onReset?:()=>void;busy:boolean;dirty:boolean}){
  const geometry=parseFrameFields(value)
  return <form aria-label="Расположение сетевой рамки" onSubmit={e=>{e.preventDefault();if(geometry)onSave(geometry)}}>
    <div className="decisionFlowFields">{fields.map(([key,label,min,max])=><label key={key}>{label}<input
      aria-label={'Рамка: '+label} type="number" step="any" min={min} max={max} required value={value[key]}
      onChange={e=>onChange({...value,[key]:e.target.value})}/></label>)}</div>
    <div className="decisionActions"><button className="primary" disabled={busy||!dirty||!geometry}>Сохранить расположение</button>
      {onReset&&<button type="button" disabled={busy} onClick={onReset}>Авторазмещение</button>}</div>
  </form>
}
