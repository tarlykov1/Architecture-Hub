import {useRef,useState,type ReactNode} from 'react'

type TabOption<T extends string>={id:T;label:string}
type TabProps<T extends string>={
  groupId:string;label:string;className:string;options:readonly TabOption<T>[];
  active:T;onSelect:(id:T)=>void;disabled?:boolean
}

export function InspectorTabs<T extends string>({groupId,label,className,options,active,onSelect,disabled}:TabProps<T>){
  const [focused,setFocused]=useState<T|null>(null)
  const buttons=useRef(new Map<T,HTMLButtonElement>())
  return <div className={className} role="tablist" aria-label={label}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(null)}}>
    {options.map(({id,label:title},index)=><button key={id} type="button" role="tab" disabled={disabled}
      id={groupId+'-tab-'+id} aria-controls={groupId+'-panel-'+id}
      aria-selected={active===id} tabIndex={(focused??active)===id?0:-1} className={active===id?'current':''}
      ref={element=>{if(element)buttons.current.set(id,element);else buttons.current.delete(id)}}
      onFocus={()=>setFocused(id)} onClick={()=>onSelect(id)}
      onKeyDown={event=>{
        let next:number
        switch(event.key){
          case 'ArrowLeft': next=(index+options.length-1)%options.length;break
          case 'ArrowRight': next=(index+1)%options.length;break
          case 'Home': next=0;break
          case 'End': next=options.length-1;break
          default:return
        }
        event.preventDefault()
        buttons.current.get(options[next].id)?.focus()
      }}>{title}</button>)}
  </div>
}

export function InspectorTabPanel({groupId,name,active,children}:{groupId:string;name:string;active:boolean;children:ReactNode}){
  return <div role="tabpanel" id={groupId+'-panel-'+name} aria-labelledby={groupId+'-tab-'+name} hidden={!active} tabIndex={active?0:undefined}>{active?children:null}</div>
}
