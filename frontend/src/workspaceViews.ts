import {SECTION_PATHS} from './workspaceRoutes'

export type ViewLayer='business'|'systems'|'infrastructure'|'flows'
export type TeamView={id:string;name:string;layer:ViewLayer;query:string;kind:string;verification:string}
type Common={query:string;kind:string;verification:string}
export type PersonalViewConfig=Common & (
  {layer:'systems';pd:'all'|'yes'|'no'|'unknown';protection:string} |
  {layer:'business';areas:string[]} |
  {layer:'infrastructure';system:string;mode:'diagram'|'registry'|'cards';group:'auto'|'environment'|'zone'|'components';external:boolean;zones:boolean} |
  {layer:'flows';system:string;areas:string[];mode:'diagram'|'cards'|'flows'|'sequence';orientation:'horizontal'|'vertical';density:'compact'|'normal'|'spacious';overview:boolean;detail:'auto'|'systems'|'components';group:boolean;focus:string;flowId:string;focusOnly:boolean;depth:number;direction:'both'|'incoming'|'outgoing'}
)
export type PersonalView={id:string;name:string;config:PersonalViewConfig}
type Identity={id:string|null;auth_kind:string}
const prefix='architecture-hub:views:v2:'
const one=(v:unknown,values:readonly string[])=>typeof v==='string'&&values.includes(v)
const str=(v:unknown,max=500):v is string=>typeof v==='string'&&v.length<=max
const bool=(v:unknown)=>typeof v==='boolean'
const ids=(v:unknown)=>Array.isArray(v)&&v.length<=100&&v.every(i=>str(i,200))
export function isViewId(v:unknown):v is string{return typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)}
export function personalViewOwner(profile:Identity|null,tokenReady:boolean):string{
  if(!tokenReady)return 'demo'
  if(!profile)return ''
  if(profile.auth_kind==='named_user')return profile.id?'account:'+profile.id:''
  // These modes have no individual identity. Retain browser-only views in
  // separate namespaces; never assign another person's unowned v1 views.
  if(profile.auth_kind==='open_access'||profile.auth_kind==='development')return 'browser:'+profile.auth_kind
  return ''
}
export function validConfig(value:unknown):value is PersonalViewConfig{
  if(!value||typeof value!=='object')return false
  const v=value as Record<string,unknown>
  if(!str(v.query)||!str(v.kind,80)||!one(v.verification,['all','draft','assumed','verified']))return false
  switch(v.layer){
    case 'systems': return one(v.pd,['all','yes','no','unknown'])&&one(v.protection,['all','','UZ1','UZ2','UZ3','UZ4'])
    case 'business': return ids(v.areas)
    case 'infrastructure': return str(v.system,200)&&one(v.mode,['diagram','registry','cards'])&&one(v.group,['auto','environment','zone','components'])&&bool(v.external)&&bool(v.zones)
    case 'flows': return str(v.system,200)&&ids(v.areas)&&one(v.mode,['diagram','cards','flows','sequence'])&&one(v.orientation,['horizontal','vertical'])&&one(v.density,['compact','normal','spacious'])&&bool(v.overview)&&one(v.detail,['auto','systems','components'])&&bool(v.group)&&str(v.focus,200)&&str(v.flowId,200)&&bool(v.focusOnly)&&[1,2,3].includes(v.depth as number)&&one(v.direction,['both','incoming','outgoing'])
    default:return false
  }
}
function validView(value:unknown):value is PersonalView{
  if(!value||typeof value!=='object')return false
  const v=value as PersonalView
  return isViewId(v.id)&&str(v.name,80)&&!!v.name.trim()&&validConfig(v.config)
}
export function hasUnownedViews():boolean{
  try {return !!localStorage.getItem('architecture-hub:views:v1')}catch{return false}
}
export function readPersonalViews(owner:string):PersonalView[]{
  if(!owner)return []
  try {
    const raw:unknown=JSON.parse(localStorage.getItem(prefix+owner)||'[]')
    return Array.isArray(raw)?raw.filter(validView).slice(-30):[]
  }catch{return []}
}
export function writePersonalViews(owner:string,views:PersonalView[]){
  if(!owner||!views.every(validView))throw new Error('Invalid personal view')
  localStorage.setItem(prefix+owner,JSON.stringify(views.slice(-30)))
}
export function personalViewUrl(view:PersonalView):string{
  return SECTION_PATHS[view.config.layer]+'?personalView='+encodeURIComponent(view.id)
}
export function readPersonalViewId(search:string):string{
  const id=new URLSearchParams(search).get('personalView')
  return isViewId(id)?id:''
}
