export type DeclaredHop={id:string;kind:'asset'|'segment';notes:string;verification:'draft'|'assumed'|'verified'}
export type PathOption={id:string;kind:DeclaredHop['kind'];name:string;scope?:'registered'|'proposed'}
export type DecisionFlowPath={id:string;name:string;source_id:string;target_id:string;hops:string;options:PathOption[]}
export const pathVerification={draft:'Черновик',assumed:'Предположение',verified:'Подтверждено'}
export const readDeclaredPath=(value:string|null|undefined):DeclaredHop[]=>{
  if(!value||value==='—')return []
  const parsed=JSON.parse(value)
  if(!Array.isArray(parsed))throw new Error('Некорректный путь')
  return parsed
}
// Stable property order matches the backend canonical JSON representation.
export const writeDeclaredPath=(rows:DeclaredHop[]):string=>JSON.stringify(rows.map(h=>({id:h.id,kind:h.kind,notes:h.notes,verification:h.verification})))
export const declaredPathText=(value:string|null|undefined,names?:Map<string,string>):string=>{
  if(value==null||value==='—')return '—'
  try{
    const rows=readDeclaredPath(value)
    return rows.length?rows.map((h,i)=>(i+1)+'. '+(h.kind==='asset'?'Оборудование':'Сегмент')+': '+(names?.get(h.id)?names.get(h.id)+' ('+h.id+')':h.id)+' · '+pathVerification[h.verification]+(h.notes?' · '+h.notes:'')).join(' → '):'Путь не задан'
  }catch{return 'Некорректный путь'}
}
