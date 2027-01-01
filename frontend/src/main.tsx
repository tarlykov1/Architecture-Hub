import {InspectorTabs,InspectorTabPanel} from './InspectorTabs'
import {DrawerHeader} from './DrawerHeader'
import {UnsavedFlowDecision} from './UnsavedFlowDecision'
import {ActionBar, ActionButton, ActionIcon} from './ActionButton'
import {WorkspaceScrollTop} from './WorkspaceScrollTop'
import {BusinessAreaFilter,processInBusinessAreas} from './BusinessAreaFilter'
import {acceptWorkspaceTraversal,writeWorkspaceUrl} from './workspaceHistory'
import { RegistrySelection } from './RegistrySelection'
declare const __BUILD_REVISION__: string
declare const __BUILD_TIME__: string

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlow, Background, Controls, type Connection, type Edge, type Node, type NodeChange, MarkerType, Position } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './style.css'
import Topology from './Topology'
import TechnicalDecisions from './TechnicalDecisions'
import {BusinessProcessPassport,type Passport} from './BusinessProcessPassport'
import BusinessProcessMatrix from './BusinessProcessMatrix'
import VmNetworkMatrix from './VmNetworkMatrix'
import {orderedBusinessProcesses} from './businessProcessHierarchy'
import {flowPortError} from './fieldValidation'
import {dependencyLayout,compactComponentLayout,overviewGridPositions,flowCountLabel} from './graphLayout'
import {downstreamImpact,impactRoutes} from './dependencyImpact'
import Incidents from './Incidents'
import {readDependencyDirection,readOverviewMode} from './workspaceRoutes'
import ArchitectureHome from './ArchitectureHome'
import {SectionHeader} from './SectionHeader'
import ArchitectureBoard from './ArchitectureBoard'
import MonitoringPanel from './MonitoringPanel'
import UserManagement,{ChangePasswordDialog,roleLabel,type AuthProfile} from './UserManagement'
import {canAccess,canOpenSection,sectionWriteLayer,type PermissionLayer} from './permissions'
import CmdbImpact from './CmdbImpact'
import CmdbRecord from './CmdbRecord'
import CmdbPassportDrawer from './CmdbPassportDrawer'
import CmdbQuality from './CmdbQuality'
import ArchitectureDocumentButton from './ArchitectureDocumentButton'
import WikiLinksPanel,{WikiLinksDisclosure} from './WikiLinksPanel'
import {DiagramComponentLabel,DiagramNodeLabel,diagramCardStyle} from './DiagramVisual'
import {useDiagramMeasurements} from './DiagramPortNode'
import {SystemLogo,logoFromAttributes,prepareSystemLogo} from './SystemLogo'
import {collectPerspectiveFacts,PerspectivePanel,perspectiveAvailability,loadingFactCollections,type FactCollections,type FactAvailability,type Perspective,type PerspectiveAccess} from './ArchitecturePerspectives'
import {SystemSecurityEditor,SystemSecurityMarker,SystemSecuritySummary,readSystemSecurity,pdnLevelLabel,gisClassLabel,type SystemSecurityProfile} from './SystemSecurity'
import SystemCommercial from './SystemCommercial'
import SystemTechStack from './SystemTechStack'
import {SystemComposition} from './SystemComposition'
import TechnologyInventory from './TechnologyInventory'
import {publicDemoJourney,publicDemoResponse} from './publicDemo'
import FlowDataCatalog from './FlowDataCatalog'
import SystemDataMap from './SystemDataMap'
import {parseWorkspaceRoute,withBusinessAreas,workspaceRouteUrl,type Section} from './workspaceRoutes'
import {personalViewOwner,hasUnownedViews,readPersonalViews,mutatePersonalViews,subscribePersonalViews,PERSONAL_VIEW_LIMIT,PersonalViewCapacityError,personalViewUrl,readPersonalViewId,validConfig,type PersonalView,type PersonalViewConfig,type TeamView} from './workspaceViews'
import SystemResourceMap from './SystemResourceMap'
import NetworkPathCatalog from './NetworkPathCatalog'
import {scopedFlowIds} from './flowScope'
import {shouldShowSystemsOverview} from './flowDetail'
import {groupComponents,type ComponentGroupMode} from './componentGroups'
import {ReciprocalEdge} from './ReciprocalEdge'
import {ComponentFlowBundle} from './ComponentFlowBundle'
import {ObstacleAwareEdge} from './ObstacleAwareEdge'
import {ReadonlyFlowNode,autoFlowPorts,type FlowPortPair} from './flowPorts'

import {AutoFit, Disclosure, InspectorErrorBoundary, useWorkspaceKeyboard} from './WorkspaceUI'
import './workspaceTheme.css'
import './relationToolbar.css'
import './workspaceLayout.css'

type Obj = { id: string; kind: string; name: string; description: string; status: string; attributes: Record<string, unknown> }
type Rel = { id: string; source_id: string; target_id: string; kind: string; description: string }
type Infra = {id:string;system_id:string;parent_id:string|null;kind:string;name:string;description:string;details:Record<string,unknown>}
type Flow = {id:string;source_id:string;target_id:string;name:string;data_description:string;protocol:string;port:string;security:string;schedule:string;verification:string}
type Segment = {id:string;name:string;kind:string;description:string;verification:string}
type Nic = {id:string;item_id:string;name:string;ip_address:string;zone_id:string|null;vlan_id:string|null;vrf_id:string|null}
type Category = {id:string;name:string}
type BusinessProcess = {id:string;category_id:string;name:string;description:string}
type BusinessLink = {id:string;process_id:string;system_id:string;role:string}
type Diagram = { id: string; name: string; positions: Record<string, { x: number; y: number }> }

// Keep the API token across reloads in this tab, but not in persistent localStorage.
const ACCESS_TOKEN_STORAGE_KEY = 'architecture-hub:access-token:session'
function readAccessToken(): string {
  try { return sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || '' }
  catch { return '' }
}
let openAccess = false
let accessToken = readAccessToken()
function saveAccessToken(value: string): void {
  accessToken = value.trim()
  try {
    if (accessToken) sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, accessToken)
    else sessionStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY)
  } catch { /* Private browsing can disable session storage. */ }
}
async function signInWithPassword(password:string,username=''):Promise<string>{
 const response=await fetch('/api/auth/login',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password,username:username.trim().toLowerCase()}),
  cache:'no-store',credentials:'omit',
 })
 if(!response.ok){
  if(response.status===401)throw new Error('Неверный логин или пароль.')
  if(response.status===429)throw new Error('Слишком много попыток. Повторите позже.')
  if(response.status===503)throw new Error('Вход по паролю ещё не настроен на сервере. Обратитесь к администратору.')
  throw new Error('Не удалось выполнить вход. Проверьте подключение и повторите попытку.')
 }
 const result=await response.json() as {access_token?:unknown}
 if(typeof result.access_token!=='string'||!result.access_token)throw new Error('Сервер вернул некорректную сессию.')
 return result.access_token
}
class ApiForbiddenError extends Error {}
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  if (!accessToken && !openAccess) {
    if ((init?.method || 'GET').toUpperCase() !== 'GET') throw new Error('Демонстрационный режим: изменения не сохраняются. Для работы с реестром войдите в рабочее пространство.')
    return publicDemoResponse(url) as T
  }
  const requestToken=accessToken
  const response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}), ...init?.headers } })
  if (!response.ok) {
    if(response.status===401){
      // A revoked or expired account must not continue displaying protected
      // data just because a stale token remains in sessionStorage.
      if(accessToken===requestToken){
        saveAccessToken('')
        openAccess=false
        window.dispatchEvent(new Event('architecture-hub:session-expired'))
      }
      throw new Error('Сеанс завершился или ключ недействителен. Войдите снова.')
    }
    if(response.status===403)throw new ApiForbiddenError('Недостаточно прав для этого действия.')
    const detail=await response.text()
    let message=detail
    try{
      const payload=JSON.parse(detail) as {detail?:unknown}
      if(typeof payload.detail==='string')message=payload.detail
    }catch{/* Non-JSON API response. */}
    throw new Error(message || 'Ошибка обращения к API')
  }
  return response.status === 204 ? undefined as T : response.json()
}

function readComponentView() {
  const route=parseWorkspaceRoute(window.location)
  let value=new URLSearchParams(location.search).get('view')
  if(route.layer!=='infrastructure'){
    try{value=localStorage.getItem('architecture-hub-component-view-v1')}catch{/* Storage unavailable. */}
  }
  if(value==='board')return 'diagram'
  return value==='diagram'||value==='resources'||value==='cards'||value==='composition'?value:'registry'
}
function readWorkspaceSystem() {
  const route=parseWorkspaceRoute(window.location)
  return route.layer==='systems'?new URLSearchParams(location.search).get('system')||'':route.systemId
}
function networkTypeLabel(kind:string) {
  return kind==='zone'?'Зона':kind.toUpperCase()
}
function networkVerificationLabel(status:string) {
  return status==='verified'?'Подтверждено':status==='draft'?'Черновик':'Предположение'
}
function readFlowView() {
  const route=parseWorkspaceRoute(window.location)
  if(route.flowId)return 'diagram'
  const mode=readOverviewMode(location.search)
  return mode==='flows'||mode==='sequence'?mode:'cards'
}
function readBusinessView() {
  const view=new URLSearchParams(location.search).get('view')
  return view==='map'||view==='matrix'?view:'registry'
}
function App() {
  useWorkspaceKeyboard()
  const [qualityOpen,setQualityOpen]=useState(false)
  const [qualityRefresh,setQualityRefresh]=useState(0)
  const [cmdbPassportId,setCmdbPassportId]=useState('')
  const [componentGroupMode,setComponentGroupMode]=useState<'auto'|'environment'|'zone'|'components'>('auto')
  const [expandedComponentGroup,setExpandedComponentGroup]=useState('')
  const [componentView,setComponentView]=useState<'diagram'|'registry'|'cards'|'composition'|'resources'>(readComponentView)
  const [areaIds,setAreaIds]=useState(()=>new URLSearchParams(location.search).getAll('area'))
  const [registryRegions,setRegistryRegions]=useState<Record<string,string[]>|null>(null)
  const [mapNavigationLocked,setMapNavigationLocked]=useState(false)
  const [homeEntry,setHomeEntry]=useState(()=>readOverviewMode(location.search))
  const [dependencyDirection,setDependencyDirection]=useState(()=>readDependencyDirection(location.search))
  const [logicalRegister,setLogicalRegister]=useState(()=>new URLSearchParams(location.search).get('view')==='register')
  const [systemsShowTechnologyInventory,setSystemsShowTechnologyInventory]=useState(()=>location.pathname==='/systems'&&new URLSearchParams(location.search).get('tab')==='technologies')
  const [flowEditMode,setFlowEditMode]=useState(false)
  const [flowView,setFlowView]=useState<'diagram'|'cards'|'flows'|'sequence'>(readFlowView)
  useEffect(()=>{
    try{localStorage.setItem('architecture-hub-component-view-v1',componentView)}catch{/* Storage unavailable. */}
  },[componentView])
  useEffect(()=>{
    try{localStorage.setItem('architecture-hub-flow-view-v1',flowView)}catch{/* Storage unavailable. */}
  },[flowView])
  const [authOpen,setAuthOpen]=useState(false)
  const [authDraft,setAuthDraft]=useState('')
  const [authUsername,setAuthUsername]=useState('')
  const [authProfile,setAuthProfile]=useState<AuthProfile|null>(null)
  const [userManagerOpen,setUserManagerOpen]=useState(false)
  const [changePasswordOpen,setChangePasswordOpen]=useState(false)
  const [authMode,setAuthMode]=useState<'password'|'key'>('password')
  const [authError,setAuthError]=useState('')
  const [authBusy,setAuthBusy]=useState(false)
  const [categories,setCategories] = useState<Category[]>([])
  const [processes,setProcesses] = useState<BusinessProcess[]>([])
  const [businessLinks,setBusinessLinks] = useState<BusinessLink[]>([])
  const [businessEditorOpen,setBusinessEditorOpen] = useState(false)
  const [processDetailId,setProcessDetailId]=useState('')
  const [businessPassportId,setBusinessPassportId] = useState('')
  const [businessPassports,setBusinessPassports] = useState<Passport[]>([])
  const [businessView,setBusinessView] = useState(readBusinessView)
  const [businessEditId,setBusinessEditId] = useState('')
  const [businessCategoryId,setBusinessCategoryId] = useState('')
  const [businessNewCategory,setBusinessNewCategory] = useState('')
  const [businessName,setBusinessName] = useState('')
  const [businessDescription,setBusinessDescription] = useState('')
  const [businessSystemId,setBusinessSystemId] = useState('')
  const [businessSaving,setBusinessSaving] = useState(false)
  const [businessError,setBusinessError] = useState('')
  const [segments,setSegments] = useState<Segment[]>([])
  const [nics,setNics] = useState<Nic[]>([])
  const [viewMode,setViewMode] = useState<'architecture'|'security'>('architecture')
  const initialCard=()=>parseWorkspaceRoute(window.location).layer==='flows'?new URLSearchParams(location.search).get('card')||'':''
  const [linkedFlowCard,setLinkedFlowCard]=useState(initialCard)
  const [selectedFlow,setSelectedFlow] = useState(()=>parseWorkspaceRoute(window.location).flowId||initialCard())
  // The focus belongs to the overview URL so a link from the flow registry
  // works even across a reload, browser back/forward and a reopened tab.
  const [homeFocusSystemId,setHomeFocusSystemId]=useState(
    ()=>new URLSearchParams(window.location.search).get('focus')||''
  )
  const [highlightedFlowComponent,setHighlightedFlowComponent] = useState('')
  const [dataTab,setDataTab]=useState<'map'|'catalog'|'matrix'>('map')
  const [securityTab,setSecurityTab]=useState(false)
  const [flowDataOpen,setFlowDataOpen]=useState(false)
  const [equipmentOpen,setEquipmentOpen]=useState(()=>location.pathname==='/systems'&&new URLSearchParams(location.search).get('tab')==='equipment')
  const [networkPathOpen,setNetworkPathOpen]=useState(false)
  const [systemDataId,setSystemDataId]=useState('')
  const [flowFocusOnly,setFlowFocusOnly] = useState(()=>Boolean(parseWorkspaceRoute(window.location).flowId))
  const [groupFlowEdges,setGroupFlowEdges] = useState(true)
  const [expandedFlowPair,setExpandedFlowPair] = useState('')
  const [flowDirection,setFlowDirection] = useState<'both'|'incoming'|'outgoing'>('both')
  const [flowComponentQuery,setFlowComponentQuery] = useState('')
  const [flowComponentFocus,setFlowComponentFocus] = useState('')
  const [flowSystemOverview,setFlowSystemOverview] = useState(false)
  const [flowDetailPreference,setFlowDetailPreference]=useState<'auto'|'systems'|'components'>(()=>parseWorkspaceRoute(window.location).flowId?'components':'auto')
  const [flowLayoutDensity,setFlowLayoutDensity] = useState<'compact'|'normal'|'spacious'>('normal')
  const [flowLayoutOrientation,setFlowLayoutOrientation] = useState<'horizontal'|'vertical'>('horizontal')
  const [flowDepth,setFlowDepth] = useState(1)
  const [nicName,setNicName] = useState('eth1')
  const [nicItem,setNicItem] = useState('')
  const [nicZone,setNicZone] = useState('')
  const [nicVrf,setNicVrf] = useState('')
  const [nicVlan,setNicVlan] = useState('')
  const [kisFile,setKisFile] = useState<File|null>(null)
  const [kisPreview,setKisPreview] = useState<any>(null)
  const [kisResult,setKisResult] = useState('')
  const [focusedComponent,setFocusedComponent]=useState('')
  const [drillBundle,setDrillBundle]=useState<{pair:string;system:string;ids:string[]}|null>(null)
  const drillBundleTrigger=useRef<HTMLElement|null>(null)
  const [impactMode,setImpactMode]=useState(false)
  const [diagramEditMode,setDiagramEditMode]=useState(false)
  const [boardHasPendingChanges,setBoardHasPendingChanges]=useState(false)
  const [componentCanvasTool,setComponentCanvasTool]=useState<'move'|'connect'>('move')
  const [draggedComponentPositions,setDraggedComponentPositions]=useState<Record<string,{x:number;y:number}>>({})
  // Preserve actual measured bounds across unrelated parent renders: React Flow
  // otherwise discards the eight port bounds until ResizeObserver delivers again.
  const componentMeasurements=useDiagramMeasurements()
  const [connectionStart,setConnectionStart]=useState('')
  // Personal canvas positions are independent of technical flow data.
  // They survive navigation/reload on this browser; no infrastructure attributes are changed.
  const [componentCanvasPositions,setComponentCanvasPositions]=useState<Record<string,Record<string,{x:number;y:number}>>>(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem('architecture-hub-component-canvas-v1')||'{}')
      if(!saved||typeof saved!=='object'||Array.isArray(saved))return {}
      return saved
    }catch{return {}}
  })
  useEffect(()=>{
    try{localStorage.setItem('architecture-hub-component-canvas-v1',JSON.stringify(componentCanvasPositions))}catch{/* Storage unavailable. */}
  },[componentCanvasPositions])
  const updateComponentDrag=(changes:NodeChange[])=>{
    if(!diagramEditMode||componentCanvasTool!=='move')return
    setDraggedComponentPositions(previous=>{
      let changed=false
      const next={...previous}
      for(const change of changes){
        if(change.type!=='position')continue
        if(change.position){next[change.id]={x:change.position.x,y:change.position.y};changed=true}
        else if(change.dragging===false&&next[change.id]){delete next[change.id];changed=true}
      }
      return changed?next:previous
    })
  }
  const moveComponentOnCanvas=(systemId:string,node:Node)=>{
    if(!systemId)return
    setComponentCanvasPositions(previous=>({...previous,[systemId]:{...previous[systemId],[node.id]:{x:node.position.x,y:node.position.y}}}))
    setDraggedComponentPositions(previous=>{const next={...previous};delete next[node.id];return next})
  }
  const resetComponentCanvas=(systemId:string)=>{
    setComponentCanvasPositions(previous=>{
      const next={...previous}
      delete next[systemId]
      return next
    })
  }
  const [componentFieldGroup,setComponentFieldGroup]=useState<'all'|'network'|'system'|'other'>('all')
  const componentNetworkKeys=new Set(['security_zone','vrf','network_notes','ip_address','vlan','subnet','gateway','dns'])
  const componentSystemKeys=new Set(['environment','hostname','os','owner','version','cpu','memory','storage'])
  const [newComponentField,setNewComponentField]=useState('')
  const componentFieldLabels:Record<string,string>={environment:'Контур',security_zone:'Зона безопасности',vrf:'VRF',network_notes:'Примечания по сети',owner:'Владелец',responsible:'Ответственный',sla:'SLA',hostname:'Имя хоста',ip_address:'IP-адрес',os:'Операционная система',version:'Версия',cpu:'Процессор',memory:'Память',storage:'Хранилище',location:'Размещение',criticality:'Критичность',documentation:'Документация'}
  const [registrySelected,setRegistrySelected]=useState<string[]>([])
  const [registryBulkField,setRegistryBulkField]=useState('owner')
  const [registryBulkValue,setRegistryBulkValue]=useState('')
  const [registryBulkBusy,setRegistryBulkBusy]=useState(false)
  const [registrySort,setRegistrySort]=useState<'name'|'kind'|'system'>('name')
  const optionalRegistryColumns=[['parent','Родитель'],['environment','Контур'],['owner','Владелец'],['responsible','Ответственный'],['sla','SLA'],['zone','Зона'],['interfaces','Интерфейсы'],['flows','Потоки']] as const
  const [registryColumns,setRegistryColumns]=useState<string[]>(()=>{
    const defaults=['parent','environment','zone','interfaces','flows']
    try{
      const stored=JSON.parse(localStorage.getItem('architecture-hub-registry-columns-v1')||'null')
      return Array.isArray(stored)?stored.filter((value:unknown):value is string=>typeof value==='string'&&optionalRegistryColumns.some(([id])=>id===value)):defaults
    }catch{return defaults}
  })
  useEffect(()=>{
    try{localStorage.setItem('architecture-hub-registry-columns-v1',JSON.stringify(registryColumns))}catch{/* Storage may be unavailable. */}
  },[registryColumns])
  const registryColumnVisible=(id:string)=>registryColumns.includes(id)

  const [componentDraftOwner,setComponentDraftOwner]=useState('')
  const [componentSaving,setComponentSaving]=useState(false)
  const [componentDraft,setComponentDraft]=useState<{name:string;description:string;details:Record<string,unknown>}>({name:'',description:'',details:{}})
  function startComponentEdit(item:Infra){setComponentDraft({name:item.name,description:item.description||'',details:{...item.details}});setNewComponentField('');setComponentFieldGroup('all');setComponentDraftOwner(item.id)}
  async function saveComponentEdit(item:Infra){
    if(componentDraftOwner!==item.id||componentSaving)return
    setComponentSaving(true);setError('')
    try{
      await request('/api/infra/'+item.id,{method:'PUT',body:JSON.stringify({system_id:item.system_id,parent_id:item.parent_id,kind:item.kind,name:componentDraft.name.trim(),description:componentDraft.description,details:componentDraft.details})})
      setInfra(await request<Infra[]>('/api/infra'));setComponentDraftOwner('')
    }catch(e){setError(String(e))}finally{setComponentSaving(false)}
  }
  const [componentInspectId,setComponentInspectId]=useState('')
  const componentEditing=!!componentInspectId&&componentDraftOwner===componentInspectId
  const componentTabGroupId=React.useId()
  const [componentInspectTab,setComponentInspectTab]=useState<'passport'|'network'|'flows'|'monitoring'|'cmdb'|'governance'|'knowledge'|'incidents'>('passport')
  function componentDraftChanged(){
    const original=infra.find(item=>item.id===componentInspectId)
    if(componentEditing&&original){
      const changed=componentDraft.name!==original.name||componentDraft.description!==(original.description||'')||JSON.stringify(componentDraft.details)!==JSON.stringify(original.details)
      return changed
    }
    return false
  }
  function mayLeaveComponentPassport(){
    return !componentSaving&&(!componentDraftChanged()||window.confirm('Отменить несохранённые изменения паспорта компонента?'))
  }
  function closeComponentInspector(){
    if(!mayLeaveComponentPassport())return
    setComponentInspectId('')
    setComponentDraftOwner('')
  }
  function selectPassportSection(tab:'network'|'flows'){
    setComponentInspectTab(tab)
    document.getElementById(componentTabGroupId+'-tab-'+tab)?.focus()
  }
  function openRelatedComponent(id:string){
    if(id===componentInspectId){setComponentInspectTab('passport');return}
    if(!mayLeaveComponentPassport())return
    setComponentDraftOwner('')
    setComponentInspectId(id);setComponentInspectTab('passport')
  }
  const [passportEditId,setPassportEditId]=useState('')
  const [passportDraft,setPassportDraft]=useState<{name:string;description:string;status:string;fields:Record<string,string>;logo:string;security:SystemSecurityProfile}>({name:'',description:'',status:'draft',fields:{},logo:'',security:readSystemSecurity({})})
  const [passportLogoError,setPassportLogoError]=useState('')
  const [passportLogoPreparing,setPassportLogoPreparing]=useState(false)
  const [passportSaving,setPassportSaving]=useState(false)
  const [kisExporting,setKisExporting]=useState(false)
  const [kisOpen,setKisOpen] = useState(false)
  function editPassport(obj:Obj){
    const raw=obj.attributes?.kis_passport
    const fields:Record<string,string>={}
    if(raw&&typeof raw==='object'&&!Array.isArray(raw)){
      Object.entries(raw).forEach(([key,value])=>{if(typeof value==='string'||typeof value==='number')fields[key]=String(value)})
    }
    for(const key of ['Название ИС','Краткое наименование (используемое)','Функциональное назначение','Владелец ИС','Ответственный за сопровождение']){
      if(!(key in fields))fields[key]=''
    }
    fields['Название ИС']=obj.name
    setPassportDraft({name:obj.name,description:obj.description,status:obj.status,fields,logo:logoFromAttributes(obj.attributes)||'',security:readSystemSecurity(obj.attributes)})
    setPassportLogoError('')
    setPassportEditId(obj.id)
  }
  async function savePassport(event:React.FormEvent){
    event.preventDefault()
    const obj=objects.find(o=>o.id===passportEditId)
    if(!obj)return
    setPassportSaving(true);setError('')
    try{
      const fields={...passportDraft.fields,'Название ИС':passportDraft.name}
      const attributes:Record<string,unknown>={...obj.attributes,kis_passport:fields,security_profile:passportDraft.security}
      if(passportDraft.logo)attributes.system_logo=passportDraft.logo
      else delete attributes.system_logo
      await request('/api/objects/'+obj.id,{method:'PUT',body:JSON.stringify({
        name:passportDraft.name,kind:obj.kind,status:passportDraft.status,description:passportDraft.description,
        attributes
      })})
      await refresh();setPassportEditId('');setNotice('Паспорт ИС сохранён')
    }catch(e){setError('Не удалось сохранить паспорт: '+String(e))}
    finally{setPassportSaving(false)}
  }
  async function exportKis(id:string){
    setKisExporting(true);setError('')
    try{
      const result=await request<{filename:string;content_base64:string;notice:string}>('/api/kis/export/'+id)
      const binary=atob(result.content_base64)
      const bytes=new Uint8Array(binary.length)
      for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
      const link=document.createElement('a');link.href=url;link.download=result.filename;document.body.appendChild(link);link.click();link.remove()
      window.setTimeout(()=>URL.revokeObjectURL(url),1000)
      setNotice('Карточка КИС выгружена в Excel. '+result.notice)
    }catch(e){setError('Экспорт КИС: '+String(e))}
    finally{setKisExporting(false)}
  }
  const [kisBusy,setKisBusy] = useState(false)
  const [kisError,setKisError] = useState('')
  const [objects, setObjects] = useState<Obj[]>([])
  const [perspective,setPerspective]=useState<Perspective>('overview')
  const [panelTab,setPanelTab] = useState<'overview'|'perspectives'|'components'|'flows'|'monitoring'|'knowledge'|'incidents'|'contracts'|'technologies'|'edit'>('overview')
  const [inspectorOpen,setInspectorOpen] = useState(()=>Boolean(parseWorkspaceRoute(window.location).passportId))
  const [fullSystemTable,setFullSystemTable]=useState(false)
  const [systemFiltersOpen,setSystemFiltersOpen]=useState(false)
  const [viewsMenuOpen,setViewsMenuOpen] = useState(false)
  const [inspectorExpanded,setInspectorExpanded] = useState(()=>parseWorkspaceRoute(window.location).passportExpanded)
  // The object inspector is a non-modal drawer: clicking the workspace or
  // pressing Escape dismisses it, while interactions inside keep it open.
  useEffect(()=>{
    if(!inspectorOpen)return
    const onPointerDown=(event:PointerEvent)=>{
      // Modal passport editing must not dismiss the underlying IS drawer.
      if(passportEditId)return
      const target=event.target
      if(!(target instanceof Element)||target.closest('.details, .workspaceFilters, .homeLayerToolbar, .homeMapTools .workspaceDisclosure, .systemSecurityFilterBar, .architectureDrawerBackdrop, .editorBackdrop, .unsavedFlowDecision, .homeMapSearchMatches button, .react-flow__node, .systemNameLink, .systemRowActions button, .knowledgeWorkspaceList button'))return
      setInspectorOpen(false)
      setInspectorExpanded(false)
    }
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||passportEditId||document.querySelector('.architectureDrawerBackdrop [role="dialog"], .topologyNicDialog'))return
      setInspectorOpen(false)
      setInspectorExpanded(false)
    }
    document.addEventListener('pointerdown',onPointerDown,true)
    document.addEventListener('keydown',onKeyDown)
    return()=>{
      document.removeEventListener('pointerdown',onPointerDown,true)
      document.removeEventListener('keydown',onKeyDown)
    }
  },[inspectorOpen,passportEditId])

  const [resourceCreateSystem,setResourceCreateSystem]=useState('')
  const [inventoryAssetId,setInventoryAssetId]=useState('')
  const [editorOpen,setEditorOpen] = useState(false)
  const [cmdbKinds,setCmdbKinds] = useState<{id:string;label:string;layer:string;enabled:boolean}[]>([])
  useEffect(()=>{
    if(!editorOpen)return
    let active=true
    void request<{classes:{id:string;label:string;layer:string;enabled:boolean}[]}>('/api/cmdb/classes')
      .then(result=>{if(active)setCmdbKinds(result.classes)})
      .catch(()=>{/* retain legacy kinds if catalog cannot load */})
    return ()=>{active=false}
  },[editorOpen])
  const [registryOpen,setRegistryOpen] = useState<'network'|'flow'|null>(null)
  const [registryDirty,setRegistryDirty] = useState(false)
  const [flowClosePending,setFlowClosePending]=useState(false)
  const registryFormRef=React.useRef<HTMLFormElement>(null)
  const [networkMatrix,setNetworkMatrix] = useState(false)
  const [networkFilter,setNetworkFilter] = useState('')
  const [networkTypeFilter,setNetworkTypeFilter] = useState('all')
  const [networkDetailId,setNetworkDetailId] = useState('')
  const [networkEditId,setNetworkEditId] = useState('')
  const [networkName,setNetworkName] = useState('')
  const [networkKind,setNetworkKind] = useState('zone')
  const [networkDescription,setNetworkDescription] = useState('')
  const [networkVerification,setNetworkVerification] = useState('draft')
  const [flowEditId,setFlowEditId] = useState('')
  const [createReverseFlow,setCreateReverseFlow] = useState(false)
  const [multiExchange,setMultiExchange] = useState(false)
  const [exchangeSources,setExchangeSources] = useState<string[]>([])
  const [exchangeTargets,setExchangeTargets] = useState<string[]>([])
  const [exchangeOverrides,setExchangeOverrides] = useState<Record<string,{protocol:string;port:string;security:string;data_description:string;schedule:string;verification:string}>>({})
  const [flowSchedule,setFlowSchedule] = useState('')
  const [registryBusy,setRegistryBusy] = useState(false)
  const [registryError,setRegistryError] = useState('')
  const [networkDeleteBlockers,setNetworkDeleteBlockers] = useState<string[]>([])
  const closeRegistryEditor=()=>{
    setFlowClosePending(false);setRegistryOpen(null);setRegistryDirty(false)
  }
  const dismissRegistryEditor=()=>{
    if(registryBusy||flowClosePending)return
    if(registryDirty&&registryOpen==='flow'){setFlowClosePending(true);return}
    if(registryDirty&&!window.confirm('Закрыть редактор и отменить несохранённые изменения?'))return
    closeRegistryEditor()
  }
  const editNetwork = (n?: Segment) => {
    setPassportEditId('');setComponentInspectId('');setCreateObjectOpen(false);setKisOpen(false)
    setNetworkEditId(n?.id || '');setNetworkName(n?.name || '');setNetworkKind(n?.kind || 'zone')
    setNetworkDescription(n?.description || '');setNetworkVerification(n?.verification || 'draft')
    setRegistryDirty(false);setRegistryError('');setRegistryOpen('network')
  }
  const editFlow = (f?: Flow) => {
    setPassportEditId('');setComponentInspectId('');setCreateObjectOpen(false);setKisOpen(false)
    setCreateReverseFlow(false)
    setMultiExchange(false)
    setExchangeSources([])
    setExchangeTargets([])
    setExchangeOverrides({})
    setFlowEditId(f?.id || '');setFlowName(f?.name || '');setFlowSource(f?.source_id || '')
    setFlowTarget(f?.target_id || '');setFlowData(f?.data_description || '')
    setFlowProtocol(f?.protocol ?? '');setFlowPort(f?.port ?? '')
    setFlowSecurity(f?.security ?? 'unknown');setFlowVerification(f?.verification || 'draft')
    setFlowSchedule(f?.schedule || '');setRegistryDirty(false);setRegistryError('');setRegistryOpen('flow')
  }
  function addExchangeOnRoute(flow:Flow){
    editFlow()
    setFlowSource(flow.source_id)
    setFlowTarget(flow.target_id)
  }
  function connectComponents(connection:Connection){
    const source=infra.find(i=>i.id===connection.source)
    const target=infra.find(i=>i.id===connection.target)
    if(!source||!target){setError('Компонент не найден. Обновите схему.');return}
    if(source.id===target.id){setError('Нельзя соединить компонент с самим собой');return}
    const existing=flows.find(f=>f.source_id===source.id&&f.target_id===target.id)
    if(existing){editFlow(existing);setNotice('Поток уже существует – открыто его редактирование');return}
    editFlow()
    setFlowSource(source.id)
    setFlowTarget(target.id)
    setFlowName(source.name+' → '+target.name)
    setFlowVerification('draft')
    setNotice('Заполните параметры потока и нажмите «Сохранить» – только после этого связь появится на схеме.')
  }
  async function saveRegistry(event: React.FormEvent) {
    event.preventDefault()
    if(!tokenReady||registryBusy||!registryOpen)return
    setRegistryBusy(true);setRegistryError('')
    try {
      if(registryOpen==='network'){
        const uri='/api/networks'+(networkEditId?'/'+networkEditId:'')
        await request(uri,{method:networkEditId?'PUT':'POST',body:JSON.stringify({
          name:networkName.trim(),kind:networkKind,description:networkDescription,verification:networkVerification
        })})
        setSegments(await request<Segment[]>('/api/networks'))
      } else if(registryOpen==='flow'){
        const invalidPort=[flowPort,...Object.values(exchangeOverrides).map(value=>value.port)].map(flowPortError).find(Boolean)
        if(invalidPort)throw new Error(invalidPort)
        if(!multiExchange&&(!flowSource||!flowTarget))throw new Error('Выберите источник и получателя')
        if(!multiExchange&&flowSource===flowTarget)throw new Error('Источник и получатель должны отличаться')
        if(multiExchange&&!flowEditId){
          const sources=[...new Set(exchangeSources)]
          const targets=[...new Set(exchangeTargets)]
          if(!sources.length||!targets.length)throw new Error('Выберите хотя бы один источник и одного получателя')
          const pairs=sources.flatMap(source=>targets.filter(target=>target!==source).map(target=>({source,target})))
          if(!pairs.length)throw new Error('Источник и получатель должны отличаться')
          const shared={data_description:flowData,protocol:flowProtocol,port:flowPort,security:flowSecurity,verification:flowVerification,schedule:flowSchedule}
          let created=0
          try{
            for(const pair of pairs){
              if(flows.some(f=>f.source_id===pair.source&&f.target_id===pair.target))continue
              await request('/api/flows',{method:'POST',body:JSON.stringify({...shared,...exchangeOverrides[pair.source+'|'+pair.target],source_id:pair.source,target_id:pair.target,name:flowName.trim()+' · '+(infra.find(i=>i.id===pair.source)?.name||'Источник')+' → '+(infra.find(i=>i.id===pair.target)?.name||'Получатель')})})
              created++
            }
          }catch(e){
            setFlows(await request<Flow[]>('/api/flows'))
            throw new Error('Создано связей: '+created+'. Остальные не сохранены: '+String(e))
          }
          setFlows(await request<Flow[]>('/api/flows'))
          setRegistryOpen(null)
          setNotice('Создано связей: '+created+'. Уже существующие направления пропущены.')
          return
        }
        const uri='/api/flows'+(flowEditId?'/'+flowEditId:'')
        if(createReverseFlow&&!flowEditId&&flows.some(f=>f.source_id===flowTarget&&f.target_id===flowSource))throw new Error('Обратный поток уже существует. Откройте его для отдельного редактирования.')
        const shared={data_description:flowData,protocol:flowProtocol,port:flowPort,security:flowSecurity,verification:flowVerification,schedule:flowSchedule}
        await request(uri,{method:flowEditId?'PUT':'POST',body:JSON.stringify({
          ...shared,source_id:flowSource,target_id:flowTarget,name:flowName.trim()
        })})
        if(createReverseFlow&&!flowEditId){
          try{
            await request('/api/flows',{method:'POST',body:JSON.stringify({
              ...shared,source_id:flowTarget,target_id:flowSource,
              name:(infra.find(i=>i.id===flowTarget)?.name||'Получатель')+' → '+(infra.find(i=>i.id===flowSource)?.name||'Источник')
            })})
          }catch(e){
            setFlows(await request<Flow[]>('/api/flows'))
            throw new Error('Прямой поток сохранён, но обратный создать не удалось: '+String(e))
          }
        }
        setFlows(await request<Flow[]>('/api/flows'))
        if(!flowEditId){setSelectedFlow('');setFlowFocusOnly(false)}
      }
      setRegistryOpen(null);setNotice('Изменения сохранены')
    }catch(e){setRegistryError(String(e))}finally{setRegistryBusy(false)}
  }
  async function deleteRegistryEntry() {
    const isFlow=registryOpen==='flow'
    const id=isFlow?flowEditId:networkEditId
    if(!id||!registryOpen)return
    const label=isFlow?'поток данных':'сетевой сегмент'
    if(!window.confirm('Удалить '+label+'? Это действие нельзя отменить.'))return
    setRegistryBusy(true);setRegistryError('');setNetworkDeleteBlockers([])
    try{
      await request((isFlow?'/api/flows/':'/api/networks/')+id,{method:'DELETE'})
      if(isFlow){
        setFlows(await request<Flow[]>('/api/flows'))
        if(selectedFlow===id)setSelectedFlow('')
      }else{
        setSegments(await request<Segment[]>('/api/networks'))
        if(networkDetailId===id)setNetworkDetailId('')
      }
      setRegistryOpen(null);setNotice((isFlow?'Поток':'Сетевой сегмент')+' удалён')
    }catch(e){
      const blockers=!isFlow?nics.filter(n=>n.zone_id===id||n.vlan_id===id||n.vrf_id===id):[]
      if(blockers.length){setNetworkDeleteBlockers(blockers.map(n=>n.id));setRegistryError('Удаление сети запрещено: к ней привязаны сетевые интерфейсы. Откройте компоненты ниже и измените привязку интерфейсов перед повторной попыткой.')}
      else setRegistryError('Не удалось удалить: '+String(e))
    }
    finally{setRegistryBusy(false)}
  }
  const [personalViews,setPersonalViews]=useState<{owner:string;views:PersonalView[]}>({owner:'',views:[]})
  const [pendingPersonalView,setPendingPersonalView]=useState(()=>readPersonalViewId(location.search))
  const replaceRestoredPersonalUrl=useRef(false)
  const [activePersonalLink,setActivePersonalLink]=useState<{id:string;layer:Section}|null>(null)
  const [personalViewError,setPersonalViewError]=useState('')
  const [viewCollectionsReady,setViewCollectionsReady]=useState(false)
  const [factCollections,setFactCollections]=useState<FactCollections>(loadingFactCollections)
  const refreshGeneration=useRef(0)
  const [teamViews,setTeamViews]=useState<TeamView[]>([])
  const [teamViewSelection,setTeamViewSelection]=useState('')
  const [teamViewError,setTeamViewError]=useState('')
  const [viewSelection,setViewSelection]=useState('')
  // Search and filters belong to each section. A flow search must never hide business processes.
  const [workspaceFiltersBySection,setWorkspaceFiltersBySection] = useState<Partial<Record<Section,{query:string;kind:string;verification:string}>>>({})
  const [search,setSearch] = useState('')
  const [viewSystem,setViewSystem] = useState(readWorkspaceSystem)

  const [showExternalDependencies,setShowExternalDependencies] = useState(false)
  const [zoneMode,setZoneMode] = useState(false)
  const [infra, setInfra] = useState<Infra[]>([])
  const [flows, setFlows] = useState<Flow[]>([])
  const [flowCollectionLoaded,setFlowCollectionLoaded]=useState(false)
  const [layer, setLayer] = useState<Section>(()=>parseWorkspaceRoute(window.location).layer)
  const activeWorkspaceFilters=workspaceFiltersBySection[layer]??{query:'',kind:'all',verification:'all'}
  const {query:workspaceQuery,kind:workspaceKind,verification:workspaceVerified}=activeWorkspaceFilters
  const updateWorkspaceFilters=(patch:Partial<typeof activeWorkspaceFilters>)=>setWorkspaceFiltersBySection(previous=>({
    ...previous,
    [layer]:{query:'',kind:'all',verification:'all',...previous[layer],...patch},
  }))
  const setWorkspaceQuery=(query:string)=>updateWorkspaceFilters({query})
  const setWorkspaceKind=(kind:string)=>updateWorkspaceFilters({kind})
  const setWorkspaceVerified=(verification:string)=>updateWorkspaceFilters({verification})
  const [boardViewLayout,setBoardViewLayout]=useState<Record<string,{x:number;y:number;width?:number;height?:number;parent_id?:string}>>({})
  const [boardViewFlowAnchors,setBoardViewFlowAnchors]=useState<Record<string,FlowPortPair>>({})
  useEffect(()=>{
    let active=true
    setBoardViewLayout({})
    setBoardViewFlowAnchors({})
    if(viewSystem&&layer==='infrastructure'&&!diagramEditMode){
      void request<{positions:Record<string,{x:number;y:number;width?:number;height?:number;parent_id?:string}>;flow_anchors?:Record<string,FlowPortPair>}>('/api/board/layout/'+viewSystem)
        .then(result=>{if(active&&result){if(result.positions)setBoardViewLayout(result.positions);setBoardViewFlowAnchors(result.flow_anchors||{})}})
        .catch(()=>{/* Fallback: the registry's nodes are still visible. */})
    }
    return ()=>{active=false}
  },[viewSystem,layer,diagramEditMode])

  const [selected, setSelected] = useState(()=>parseWorkspaceRoute(window.location).passportId)
  useEffect(()=>{
    const onPopState=(event:PopStateEvent)=>{
      const route=parseWorkspaceRoute(window.location)
      if(!acceptWorkspaceTraversal(event,leaveWorkspace))return
      setAreaIds(new URLSearchParams(location.search).getAll('area'))
      setPendingPersonalView(readPersonalViewId(location.search));setActivePersonalLink(null);setViewSelection('')
      setLayer(route.layer)
      if(route.layer==='business')setBusinessView(readBusinessView())
      const tab=new URLSearchParams(location.search).get('tab')
      setEquipmentOpen(route.layer==='systems'&&tab==='equipment');setSystemsShowTechnologyInventory(route.layer==='systems'&&tab==='technologies')
      if(route.layer==='home')setHomeEntry(readOverviewMode(location.search))
      setDependencyDirection(readDependencyDirection(location.search))
      setLogicalRegister(new URLSearchParams(location.search).get('view')==='register')
      setHomeFocusSystemId(route.layer==='home'?new URLSearchParams(window.location.search).get('focus')||'':'')
      if(route.layer==='infrastructure'){setComponentView(readComponentView());setDiagramEditMode(false)}
      setViewSystem(readWorkspaceSystem())
      const card=initialCard()
      setLinkedFlowCard(card);setSelectedFlow(route.flowId||card)
      if(route.layer==='flows'){
        setFlowEditMode(false);setFlowView(readFlowView())
      }
      if(route.flowId){setFlowView('diagram');setFlowEditMode(false);setFlowDetailPreference('components');setFlowFocusOnly(true);setFlowComponentFocus('')}
      if(route.flowId||card)setWorkspaceFiltersBySection(previous=>({...previous,flows:{query:'',kind:previous.flows?.kind||'all',verification:'all'}}))
      setSelected(route.passportId)
      setInspectorOpen(Boolean(route.passportId))
      setInspectorExpanded(route.passportExpanded)
      setPanelTab('overview')
    }
    window.addEventListener('popstate',onPopState,true)
    return ()=>window.removeEventListener('popstate',onPopState,true)
  })
  const [infraName,setInfraName] = useState('')
  // The create form has its own explicit IS context; `selected` also points to passports.
  const [infraSystemId,setInfraSystemId] = useState('')
  const [infraCreating,setInfraCreating] = useState(false)
  const [infraKind,setInfraKind] = useState('vm')
  const [infraParent,setInfraParent] = useState('')
  const [infraDetails,setInfraDetails] = useState('')
  const [flowSource,setFlowSource] = useState('')
  const [flowTarget,setFlowTarget] = useState('')
  const [flowName,setFlowName] = useState('')
  const [flowData,setFlowData] = useState('')
  const [flowProtocol,setFlowProtocol] = useState('')
  const [flowPort,setFlowPort] = useState('')
  const [flowSecurity,setFlowSecurity] = useState('unknown')
  const [flowVerification,setFlowVerification] = useState('draft')
  const [relations, setRelations] = useState<Rel[]>([])
  const [diagrams, setDiagrams] = useState<Diagram[]>([])
  const [diagramId, setDiagramId] = useState('')
  function rememberDiagram(id:string){
    setDiagramId(id)
    try{sessionStorage.setItem('architecture-hub:logical-diagram',id)}catch{/* Optional view preference. */}
  }
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  const [name, setName] = useState('')
  const [createObjectOpen,setCreateObjectOpen] = useState(false)
  const [kind, setKind] = useState('system')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const [notice,setNotice] = useState('')
  const [tokenReady, setTokenReady] = useState(Boolean(accessToken)||openAccess)
  useEffect(()=>{
    if(!tokenReady||!authProfile)return
    // Links from bookmarks and old tabs must not open a workspace outside
    // this account's grants; server checks still enforce the real boundary.
    if(!canOpenSection(authProfile,true,layer)){
      resetWorkspacePanels();setHomeEntry('business');setLayer('home');setViewSystem('');setPendingPersonalView('')
    }
    if(!canAccess(authProfile,true,'diagrams','write'))setDiagramEditMode(false)
    if(!canAccess(authProfile,true,'flows','write'))setFlowEditMode(false)
  },[tokenReady,authProfile,layer])
  useEffect(()=>{
    if(!tokenReady){setAuthProfile(null);return}
    let active=true
    request<AuthProfile>('/api/auth/me')
      .then(profile=>{if(active)setAuthProfile(profile)})
      .catch(()=>{if(active){setAuthProfile(null);if(readPersonalViewId(location.search))setError('Не удалось проверить доступ к личному виду.')}})
    return()=>{active=false}
  },[tokenReady])
  const [wikiConfigured,setWikiConfigured]=useState(false)
  const [wikiStatus,setWikiStatus]=useState<'checking'|'connected'|'unconfigured'|'unavailable'>('checking')
  const [wikiPublicUrl,setWikiPublicUrl]=useState('')
  useEffect(()=>{
    if(!tokenReady){setWikiConfigured(false);setWikiStatus('unavailable');setWikiPublicUrl('');return}
    let active=true
    setWikiStatus('checking')
    request<{configured:boolean;public_url?:string}>('/api/knowledge/status')
      .then(result=>{
        if(!active)return
        setWikiConfigured(result.configured)
        setWikiStatus(result.configured?'connected':'unconfigured')
        const url=result.public_url||''
        setWikiPublicUrl(/^https:\/\//i.test(url)||/^http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(url)?url:'')
      })
      .catch(()=>{if(active){setWikiConfigured(false);setWikiStatus('unavailable');setWikiPublicUrl('')}})
    return()=>{active=false}
  },[tokenReady])
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)

  const refresh = useCallback(async () => {
    const generation=++refreshGeneration.current,loadToken=accessToken,loadOpenAccess=openAccess
    const current=()=>generation===refreshGeneration.current&&loadToken===accessToken&&loadOpenAccess===openAccess
    const atomic=Boolean(readPersonalViewId(location.search))
    setFlowCollectionLoaded(false);setViewCollectionsReady(false);setFactCollections(loadingFactCollections)
    const errors:unknown[]=[]
    // A denied collection is not proof of an empty register. Keep the legacy
    // empty-array adapter for inaccessible sections, but mark its facts unavailable.
    const load=async<T,>(url:string):Promise<{rows:T[]|undefined;status:FactAvailability}>=>{
      try{return {rows:await request<T[]>(url),status:'ready'}}
      catch(error){
        if(error instanceof ApiForbiddenError)return {rows:[],status:'unavailable'}
        if(atomic)throw error
        errors.push(error);return {rows:undefined,status:'unavailable'}
      }
    }
    const group=(...statuses:FactAvailability[]):FactAvailability=>statuses.every(status=>status==='ready')?'ready':'unavailable'
    const loadBase=()=>Promise.all([load<Obj>('/api/objects'),load<Rel>('/api/relations'),load<Diagram>('/api/diagrams')])
    const loadComponents=()=>Promise.all([load<Infra>('/api/infra'),load<Flow>('/api/flows')])
    const loadNetworks=()=>Promise.all([load<Segment>('/api/networks'),load<Nic>('/api/network-interfaces')])
    const loadBusiness=()=>Promise.all([load<Category>('/api/business/categories'),load<BusinessProcess>('/api/business/processes'),load<BusinessLink>('/api/business/system-links')])
    let d:Diagram[]=[]
    try{
      // Direct bookmarks keep atomic publication and never render partly
      // restored workspace context. Ordinary views can use independent facts.
      if(atomic){
        const [[o,r,diagrams],[i,f],[net,interfaces],[cat,proc,links]]=await Promise.all([loadBase(),loadComponents(),loadNetworks(),loadBusiness()])
        if(!current())return
        d=diagrams.rows!
        setObjects(o.rows!);setRelations(r.rows!);setDiagrams(d);setInfra(i.rows!);setFlows(f.rows!);setSegments(net.rows!);setNics(interfaces.rows!)
        setCategories(cat.rows!);setProcesses(proc.rows!);setBusinessLinks(links.rows!);setFlowCollectionLoaded(true);setViewCollectionsReady(true)
        setFactCollections({base:o.status,components:i.status,flows:f.status,networks:group(net.status,interfaces.status),business:group(proc.status,links.status)})
      }else{
        const [o,r,diagrams]=await loadBase()
        if(!current())return
        // A failed base load cannot establish the canonical context.
        if(errors.length)throw errors[0]
        d=diagrams.rows!
        setObjects(o.rows!);setRelations(r.rows!);setDiagrams(d)
        setFactCollections(previous=>({...previous,base:o.status}))
        const [i,f]=await loadComponents()
        if(!current())return
        if(i.rows)setInfra(i.rows)
        if(f.rows){setFlows(f.rows);setFlowCollectionLoaded(true)}
        setFactCollections(previous=>({...previous,components:i.status,flows:f.status}))
        const [net,interfaces]=await loadNetworks()
        if(!current())return
        if(net.rows)setSegments(net.rows)
        if(interfaces.rows)setNics(interfaces.rows)
        setFactCollections(previous=>({...previous,networks:group(net.status,interfaces.status)}))
        const [cat,proc,links]=await loadBusiness()
        if(!current())return
        if(cat.rows)setCategories(cat.rows)
        if(proc.rows)setProcesses(proc.rows)
        if(links.rows)setBusinessLinks(links.rows)
        setFactCollections(previous=>({...previous,business:group(proc.status,links.status)}))
        setViewCollectionsReady(errors.length===0)
      }
      if (d.length && !diagramId) {
        let preferred=''
        try{preferred=sessionStorage.getItem('architecture-hub:logical-diagram')||''}catch{/* Use the first available diagram. */}
        const active=d.find(diagram=>diagram.id===preferred)||d[0]
        setDiagramId(active.id);setPositions(active.positions || {})
      }
      if(errors.length)throw errors[0]
    }catch(error){
      if(!current())return
      // Never strand a spinner after a settled failure, or publish a stale
      // response from a superseded refresh or account.
      setFactCollections(previous=>Object.fromEntries(Object.entries(previous).map(([key,status])=>[key,status==='loading'?'unavailable':status])) as FactCollections)
      throw error
    }
  }, [diagramId])

  const initialBookmarkLoad=useRef(false)
  useEffect(() => {
    // StrictMode replays mount effects. Do not fetch the complete registry
    // twice for the same initial bookmark.
    if(readPersonalViewId(location.search)){if(initialBookmarkLoad.current)return;initialBookmarkLoad.current=true}
    refresh().catch(e => setError(e.message))
  }, []) // initial load
  useEffect(()=>{
    const expired=()=>{
      setTokenReady(false);setAuthProfile(null)
      setUserManagerOpen(false);setChangePasswordOpen(false)
      setInspectorOpen(false);setInspectorExpanded(false)
      resetWorkspacePanels();setHomeEntry('business');setLayer('home');setViewSystem('');setPendingPersonalView('')
      setObjects([]);setRelations([]);setDiagrams([]);setInfra([]);setFlows([])
      setSegments([]);setNics([]);setCategories([]);setProcesses([]);setBusinessLinks([])
      setError('');setNotice('Сеанс завершился или доступ был изменён. Войдите повторно.')
      void refresh().catch(e=>setError((e as Error).message))
    }
    window.addEventListener('architecture-hub:session-expired',expired)
    return()=>window.removeEventListener('architecture-hub:session-expired',expired)
  },[refresh])
  const [systemPdFilter,setSystemPdFilter]=useState<'all'|'yes'|'no'|'unknown'>('all')
  const [systemProtectionFilter,setSystemProtectionFilter]=useState('all')
  const registrySystems=objects.filter(o=>{
    const security=readSystemSecurity(o.attributes)
    return (workspaceKind==='all'||o.kind===workspaceKind)&&(!workspaceQuery||[o.name,o.kind,o.status,o.description,security.internal_class,
      security.pdn_level,security.gis_class].join(' ').toLowerCase().includes(workspaceQuery.toLowerCase()))
      &&(systemPdFilter==='all'||security.personal_data===systemPdFilter)
      &&(systemProtectionFilter==='all'||security.pdn_level===systemProtectionFilter)
  })
  const onConnect = useCallback(async (connection: Connection) => {
    if (!diagramEditMode || !connection.source || !connection.target || connection.source===connection.target) return
    try {
      await request('/api/relations', { method: 'POST', body: JSON.stringify({
        source_id: connection.source, target_id: connection.target, kind: 'integrates_with',
      }) })
      setRelations(await request<Rel[]>('/api/relations'))
    } catch (e) { setError(String(e)) }
  }, [diagramEditMode])

  async function addObject(event: React.FormEvent) {
    event.preventDefault()
    if (!tokenReady||!canWrite('systems')||!name.trim()) return
    setBusy(true); setError('')
    try {
      await request('/api/objects', { method: 'POST', body: JSON.stringify({ name: name.trim(), kind, description }) })
      setObjects(await request<Obj[]>('/api/objects'))
      setName(''); setDescription(''); setCreateObjectOpen(false)
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  async function saveDiagram() {
    setError('')
    try {
      const title = diagrams.find(d => d.id === diagramId)?.name || 'Основная карта'
      if (diagramId) {
        await request('/api/diagrams/' + diagramId, { method: 'PUT', body: JSON.stringify({ name: title, positions }) })
      } else {
        const d = await request<Diagram>('/api/diagrams', { method: 'POST', body: JSON.stringify({ name: title, positions }) })
        rememberDiagram(d.id)
      }
      setDirty(false)
      setDiagrams(await request<Diagram[]>('/api/diagrams'))
    } catch (e) { setError(String(e)) }
  }

  async function loadDemo() {
    if (dirty && !confirm('На текущей схеме есть несохранённые перемещения. Продолжить загрузку демо?')) return
    setBusy(true); setError('')
    try {
      const result = await request<{diagram_id:string; created_objects:number; created_relations:number}>('/api/demo/load', { method: 'POST' })
      const [o,r,d] = await Promise.all([
        request<Obj[]>('/api/objects'), request<Rel[]>('/api/relations'), request<Diagram[]>('/api/diagrams')
      ])
      setObjects(o); setRelations(r); setDiagrams(d)
      const demo = d.find(x => x.id === result.diagram_id)
      if (demo) { rememberDiagram(demo.id); setPositions(demo.positions || {}) }
      setSelected(''); setDirty(false)
      alert('Демонстрация загружена. Новых систем: ' + result.created_objects + ', новых связей: ' + result.created_relations + '. Данные требуют проверки.')
    } catch(e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  function closeInfrastructureEditor(){
    if(infraCreating)return
    if(resourceCreateSystem&&(infraName.trim()||infraDetails.trim()||infraParent||infraKind!=='vm')&&!window.confirm('Отменить создание компонента?'))return
    setEditorOpen(false);setResourceCreateSystem('')
  }
  async function addInfrastructure(event: React.FormEvent) {
    event.preventDefault()
    if (!infraSystemId || !objects.some(o=>o.id===infraSystemId)) {setError('Выберите информационную систему для компонента');return}
    if (infraParent && !infra.some(i=>i.id===infraParent&&i.system_id===infraSystemId)) {setError('Родительский компонент должен принадлежать выбранной ИС');return}
    setInfraCreating(true)
    setError('')
    try {
      let details:Record<string,unknown> = {}
      // Free-text network notes avoid inventing actual VLANs or IP addresses.
      if (infraDetails.trim()) details = {network_notes:infraDetails.trim()}
      await request('/api/infra',{method:'POST',body:JSON.stringify({
        system_id:infraSystemId,parent_id:infraParent||null,kind:infraKind,name:infraName,
        description:'',details
      })})
      setInfra(await request<Infra[]>('/api/infra'))
      setInfraName('');setInfraDetails('');setInfraParent('')
      resetWorkspacePanels();setViewSystem(infraSystemId);setComponentView(resourceCreateSystem?'resources':'registry');setLayer('infrastructure')
      setEditorOpen(false);setNotice('Компонент создан в выбранной ИС')
    } catch(e){setError(String(e))}finally{setInfraCreating(false)}
  }
  async function addFlow(event: React.FormEvent) {
    event.preventDefault();setError('')
    try {
      await request('/api/flows',{method:'POST',body:JSON.stringify({
        source_id:flowSource,target_id:flowTarget,name:flowName,data_description:flowData,
        protocol:flowProtocol,port:flowPort,security:flowSecurity,verification:flowVerification
      })})
      setFlows(await request<Flow[]>('/api/flows'));setFlowName('');setFlowData('')
    } catch(e){setError(String(e))}
  }
  async function loadEnterpriseDemo(){
    setBusy(true);setError('');setNotice('Загружаю демо-системы…')
    try {
      const result=await request<{new_systems:number;new_components:number;new_flows:number}>('/api/demo/enterprise',{method:'POST'})
      const [o,r,i,f]=await Promise.all([
        request<Obj[]>('/api/objects'),request<Rel[]>('/api/relations'),
        request<Infra[]>('/api/infra'),request<Flow[]>('/api/flows')
      ])
      setObjects(o);setRelations(r);setInfra(i);setFlows(f);resetWorkspacePanels();setLayer('infrastructure');setSelected('')
      setViewSystem('');setNotice('Демо-системы: добавлено '+result.new_systems+' систем, '+result.new_components+' компонентов, '+result.new_flows+' потоков. Если все значения 0 – данные уже загружены.')
    }catch(e){setError(String(e));setNotice('')}finally{setBusy(false)}
  }
  async function loadInfrastructureDemo(){
    const find = (n:string)=>objects.find(o=>o.name.toLowerCase()===n.toLowerCase())
    const zup=find('1С ЗУП'),datareon=find('DATAREON'),naumen=find('Naumen'),phone=find('Телефонный справочник')
    if(!zup||!datareon||!naumen||!phone){setError('Сначала нажмите «Загрузить демо» для создания систем');return}
    try {
      const desired=[{s:zup,name:'HR Export API',kind:'service'},
        {s:datareon,name:'Integration Adapter',kind:'service'},
        {s:naumen,name:'Directory API',kind:'service'},
        {s:phone,name:'Directory DB',kind:'database'},
        {s:phone,name:'VM-DIR-DEMO-01',kind:'vm'}]
      const existing=await request<Infra[]>('/api/infra')
      const lookup:Record<string,string>={}
      for(const x of desired){
        let row=existing.find(i=>i.system_id===x.s.id&&i.name===x.name)
        if(!row)row=await request<Infra>('/api/infra',{method:'POST',body:JSON.stringify({
          system_id:x.s.id,name:x.name,kind:x.kind,details:{network_notes:'ДЕМО: VLAN, VRF и зона пока не подтверждены'}
        })})
        lookup[x.name]=row.id
      }
      const actual=await request<Flow[]>('/api/flows')
      const legs=[['HR Export API','Integration Adapter','Кадровые данные'],
        ['Integration Adapter','Directory API','Данные сотрудников'],
        ['Integration Adapter','Directory DB','Данные справочника']]
      for(const [source,target,description] of legs) {
        if(!actual.some(f=>f.source_id===lookup[source]&&f.target_id===lookup[target])){
          await request('/api/flows',{method:'POST',body:JSON.stringify({
            source_id:lookup[source],target_id:lookup[target],name:description,
            data_description:'ДЕМО – состав полей уточнить',protocol:'HTTPS',port:'443',
            security:'TLS',verification:'draft'
          })})
        }
      }
      setInfra(await request<Infra[]>('/api/infra'));setFlows(await request<Flow[]>('/api/flows'))
      resetWorkspacePanels();setLayer('infrastructure');alert('Демо инфраструктуры добавлено. Сетевые и транспортные параметры условные.')
    }catch(e){setError(String(e))}
  }
  async function kisPayload(file:File){
    if(file.size>12*1024*1024)throw new Error('Максимальный размер файла – 12 МБ')
    const content_base64=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(String(reader.result).split(',')[1]||'')
      reader.onerror=()=>reject(new Error('Ошибка чтения файла'))
      reader.readAsDataURL(file)
    })
    return {filename:file.name,content_base64}
  }
  async function previewKis(){
    if(!tokenReady||!canWrite('import')||!kisFile)return
    setKisBusy(true);setKisError('');setKisPreview(null)
    try{setKisPreview(await request<any>('/api/kis/preview',{method:'POST',body:JSON.stringify(await kisPayload(kisFile))}));setKisResult('')}
    catch(e){setKisError(String(e))}finally{setKisBusy(false)}
  }
  async function importKis(){
    if(!tokenReady||!canWrite('import')||!kisFile||!kisPreview)return
    if(!confirm('Импортировать паспорт, ВМ и СУБД? Существующие записи не будут перезаписаны.'))return
    setKisBusy(true);setKisError('')
    try{const result=await request<any>('/api/kis/import',{method:'POST',body:JSON.stringify(await kisPayload(kisFile))})
      setKisResult(result.message+' Создано систем: '+result.created_systems+', ВМ: '+result.created_vms+', БД: '+result.created_databases)
      const [o,i]=await Promise.all([request<Obj[]>('/api/objects'),request<Infra[]>('/api/infra')]);setObjects(o);setInfra(i)
    }catch(e){setKisError(String(e))}finally{setKisBusy(false)}
  }
  function openBusinessEditor(process?:BusinessProcess){
    setBusinessEditId(process?.id||'')
    setBusinessCategoryId(process?.category_id||categories.find(category=>areaIds.includes('business:'+category.id))?.id||categories[0]?.id||'')
    setBusinessNewCategory('')
    setBusinessName(process?.name||'')
    setBusinessDescription(process?.description||'')
    setBusinessSystemId('')
    setBusinessError('');setBusinessEditorOpen(true)
  }
  async function saveBusinessProcess(event:React.FormEvent){
    event.preventDefault()
    if((!businessCategoryId&&!businessNewCategory.trim())||!businessName.trim()){setBusinessError('Укажите категорию и название бизнес-процесса');return}
    setBusinessSaving(true);setBusinessError('')
    try{
      let categoryId=businessCategoryId
      if(businessNewCategory.trim()){
        const category=await request<Category>('/api/business/categories',{method:'POST',body:JSON.stringify({name:businessNewCategory.trim()})})
        categoryId=category.id;setBusinessCategoryId(category.id);setBusinessNewCategory('')
        setCategories(await request<Category[]>('/api/business/categories'))
      }
      const process=await request<BusinessProcess>(businessEditId?'/api/business/processes/'+businessEditId:'/api/business/processes',{
        method:businessEditId?'PUT':'POST',body:JSON.stringify({category_id:categoryId,name:businessName.trim(),description:businessDescription})
      })
      setBusinessEditId(process.id) // If the link fails, retry updates this ID instead of creating a duplicate.
      setProcesses(await request<BusinessProcess[]>('/api/business/processes'))
      if(businessSystemId&&!businessLinks.some(l=>l.process_id===process.id&&l.system_id===businessSystemId)){
        await request('/api/business/system-links',{method:'POST',body:JSON.stringify({process_id:process.id,system_id:businessSystemId,role:'supporting'})})
        setBusinessLinks(await request<BusinessLink[]>('/api/business/system-links'))
      }
      setBusinessEditorOpen(false);setNotice('Бизнес-процесс сохранён')
    }catch(e){setBusinessError('Не удалось завершить сохранение: '+String(e))}
    finally{setBusinessSaving(false)}
  }
  async function loadBusiness(){
    setError('');setNotice('Загружаю бизнес-процессы…')
    try {
      const result=await request<{created:number}>('/api/demo/business',{method:'POST'})
      const [a,b,c]=await Promise.all([request<Category[]>('/api/business/categories'),request<BusinessProcess[]>('/api/business/processes'),request<BusinessLink[]>('/api/business/system-links')])
      setCategories(a);setProcesses(b);setBusinessLinks(c);resetWorkspacePanels();setLayer('business')
      setNotice('Бизнес-слой загружен, новых записей: '+result.created+'. Демонстрационные связи требуют проверки.')
    }catch(e){setError(String(e));setNotice('')}
  }
  async function loadNetworks(){
    setError('');setNotice('Загружаю демо-сети…')
    try {
      const result=await request<{added_segments:number;added_interfaces:number;message?:string}>('/api/demo/networks',{method:'POST'})
      const [a,b]=await Promise.all([request<Segment[]>('/api/networks'),request<Nic[]>('/api/network-interfaces')])
      setSegments(a);setNics(b);setViewMode('security');resetWorkspacePanels();setLayer('infrastructure');setViewSystem('');
      setNotice(result.message || 'Демо-сети: добавлено '+result.added_segments+' сегментов, '+result.added_interfaces+' интерфейсов. Если значения 0 – сети уже загружены.')
    }catch(e){setError(String(e));setNotice('')}
  }
  async function addNIC(e:React.FormEvent){
    e.preventDefault()
    try {
      await request('/api/network-interfaces',{method:'POST',body:JSON.stringify({
        item_id:nicItem,name:nicName,zone_id:nicZone||null,vrf_id:nicVrf||null,vlan_id:nicVlan||null
      })})
      setNics(await request<Nic[]>('/api/network-interfaces'));setNicName('eth1')
    }catch(e){setError(String(e))}
  }
  async function addDiagram() {
    const title = prompt('Название новой схемы:')
    if (!title?.trim()) return
    try {
      const d = await request<Diagram>('/api/diagrams', { method: 'POST', body: JSON.stringify({ name: title.trim(), positions: {} }) })
      setDiagrams(ds => [...ds, d]); rememberDiagram(d.id); setPositions({}); setDirty(false)
    } catch (e) { setError(String(e)) }
  }

  function selectDiagram(id: string) {
    if (dirty && !confirm('Несохранённые изменения схемы будут потеряны. Продолжить?')) return
    const d = diagrams.find(x => x.id === id)
    if (d) { rememberDiagram(id); setPositions(d.positions || {}); setDirty(false) }
  }

  useEffect(()=>{
    if(layer!=='business'||!tokenReady)return
    let alive=true
    request<Passport[]>('/api/business/process-passports')
      .then(data=>{if(alive)setBusinessPassports(Array.isArray(data)?data:[])})
      .catch(()=>{if(alive)setBusinessPassports([])})
    return()=>{alive=false}
  },[layer,tokenReady,processes])
  useEffect(()=>{setDiagramEditMode(false);setViewsMenuOpen(false)},[layer])
  useEffect(()=>{setViewsMenuOpen(false)},[viewSystem])

  const resourceSystems=objects.filter(object=>object.kind==='system')
  const firstResourceSystem=resourceSystems[0]?.id
  useEffect(()=>{
    if(layer==='infrastructure'&&componentView==='resources'&&!viewSystem&&firstResourceSystem){
      setViewSystem(firstResourceSystem)
    }
  },[layer,componentView,viewSystem,firstResourceSystem])

  const detail = objects.find(o => o.id === selected)
  function openResourceMap(systemId:string){
    if(!leaveWorkspace())return
    setViewSystem(systemId||firstResourceSystem||'')
    setDiagramEditMode(false)
    setComponentView('resources')
    setInspectorOpen(false)
    setLayer('infrastructure')
  }
  const drill = objects.find(o=>o.id===viewSystem)
  const detailItems = infra.filter(i=>i.system_id===selected)
  const localComponents=infra.filter(i=>i.system_id===viewSystem)
  const localIds=new Set(localComponents.map(i=>i.id))
  const externalIds=new Set<string>()
  if(showExternalDependencies)for(const f of flows){
    if(localIds.has(f.source_id)&&!localIds.has(f.target_id))externalIds.add(f.target_id)
    if(localIds.has(f.target_id)&&!localIds.has(f.source_id))externalIds.add(f.source_id)
  }
  useEffect(()=>{setExpandedComponentGroup('')},[viewSystem,workspaceQuery,workspaceKind,showExternalDependencies])
  const scopedItems=infra.filter(i=>(localIds.has(i.id)||externalIds.has(i.id))&&(workspaceKind==='all'||i.kind===workspaceKind)&&(!workspaceQuery||[i.name,i.description,i.kind,...Object.values(i.details).map(v=>typeof v==='object'?JSON.stringify(v):String(v)),objects.find(o=>o.id===i.system_id)?.name||''].join(' ').toLowerCase().includes(workspaceQuery.toLowerCase())))
  const scopedIds=new Set(scopedItems.map(i=>i.id))
  const scopedFlows=flows.filter(f=>scopedIds.has(f.source_id)||scopedIds.has(f.target_id))
  const visibleDrillFlows=scopedFlows.filter(f=>scopedIds.has(f.source_id)&&scopedIds.has(f.target_id))
  const effectiveComponentGroupMode:ComponentGroupMode|null=componentGroupMode==='components'?null:componentGroupMode==='auto'?(scopedItems.length>18?'environment':null):componentGroupMode
  const groupedComponents=effectiveComponentGroupMode?groupComponents(scopedItems.map(i=>({id:i.id,environment:String(i.details.environment||''),zone:nics.find(n=>n.item_id===i.id)?.zone_id?segments.find(s=>s.id===nics.find(n=>n.item_id===i.id)?.zone_id)?.name||'':String(i.details.security_zone||'')})),visibleDrillFlows,effectiveComponentGroupMode):null
  const isComponentGroupOverview=!!groupedComponents&&!expandedComponentGroup
  const isComponentGroupDetail=!!groupedComponents&&!!expandedComponentGroup
  const groupMemberIds=new Set(groupedComponents?.nodes.find(group=>group.id===expandedComponentGroup)?.memberIds||[])
  const displayedComponentCount=isComponentGroupOverview?groupedComponents!.nodes.length:isComponentGroupDetail?groupMemberIds.size:scopedItems.length

const filterInfra=(i:Infra)=>(!viewSystem||i.system_id===viewSystem)&&(workspaceKind==='all'||i.kind===workspaceKind)&&(!workspaceQuery||[i.name,i.description,i.kind,...Object.values(i.details).map(v=>typeof v==='object'?JSON.stringify(v):String(v)),objects.find(o=>o.id===i.system_id)?.name||''].join(' ').toLowerCase().includes(workspaceQuery.toLowerCase()))
  const filterFlow=(f:Flow)=>(!viewSystem||scopedIds.has(f.source_id)||scopedIds.has(f.target_id))&&(workspaceVerified==='all'||f.verification===workspaceVerified)&&(!workspaceQuery||[f.name,f.data_description,f.protocol,infra.find(i=>i.id===f.source_id)?.name||'',infra.find(i=>i.id===f.target_id)?.name||''].join(' ').toLowerCase().includes(workspaceQuery.toLowerCase()))
  const workspaceLayer=layer==='business'||layer==='systems'||layer==='infrastructure'||layer==='flows'?layer:null
  const personalOwner=personalViewOwner(authProfile,tokenReady)
  const personalOwnerRef=useRef(personalOwner);personalOwnerRef.current=personalOwner
  const personalMutationRef=useRef<{owner:string;id:symbol}|null>(null)
  const [personalViewBusy,setPersonalViewBusy]=useState(false)
  const savedViews=personalViews.owner===personalOwner?personalViews.views:[]
  const activeSavedViews=savedViews.filter(v=>v.config.layer===workspaceLayer)
  const teamSession=tokenReady&&authProfile?authProfile.auth_kind+':'+(authProfile.id||authProfile.role):''
  const [teamViewsOwner,setTeamViewsOwner]=useState('')
  const teamOwnerRef=useRef(teamSession);teamOwnerRef.current=teamSession
  const teamCanRead=!!teamSession&&canAccess(authProfile,tokenReady,'views','read')
  const teamCanWrite=teamCanRead&&canAccess(authProfile,tokenReady,'views','write')
  const [teamViewBusy,setTeamViewBusy]=useState(false)
  const visibleTeamViews=teamViewsOwner===teamSession&&teamCanRead?teamViews:[]
  useEffect(()=>{
    setTeamViews([]);setTeamViewsOwner('');setTeamViewSelection('');setTeamViewError('')
    if(!teamCanRead)return
    let active=true
    request<TeamView[]>('/api/views').then(result=>{if(active&&teamOwnerRef.current===teamSession){setTeamViews(result);setTeamViewsOwner(teamSession)}})
      .catch(e=>{if(active)setTeamViewError('Общие виды недоступны: '+String(e))})
    return()=>{active=false}
  },[teamSession,teamCanRead])
  async function saveTeamView(){
    if(!workspaceLayer||!teamCanWrite||teamViewBusy)return
    const name=window.prompt('Название общего представления команды')
    if(!name?.trim())return
    const owner=teamSession
    setTeamViewError('');setTeamViewBusy(true)
    try{
      const saved=await request<TeamView>('/api/views',{method:'POST',body:JSON.stringify({
        name:name.trim(),layer:workspaceLayer,query:workspaceQuery,kind:workspaceKind,verification:workspaceVerified
      })})
      const rows=await request<TeamView[]>('/api/views')
      if(teamOwnerRef.current===owner){setTeamViews(rows);setTeamViewsOwner(owner);setTeamViewSelection(saved.id);setNotice('Общее представление сохранено')}
    }catch(e){if(teamOwnerRef.current===owner)setTeamViewError(String(e))}
    finally{setTeamViewBusy(false)}
  }
  function applyTeamView(id:string){
    const v=visibleTeamViews.find(v=>v.id===id&&v.layer===workspaceLayer)
    if(!v){setTeamViewSelection('');return}
    if(!leaveWorkspace())return
    setTeamViewSelection(id);setViewSelection('');setActivePersonalLink(null);setViewsMenuOpen(true)
    setWorkspaceQuery(v.query);setWorkspaceKind(v.kind);setWorkspaceVerified(v.verification)
  }
  async function removeTeamView(){
    if(!teamCanWrite||teamViewBusy||!visibleTeamViews.some(v=>v.id===teamViewSelection&&v.layer===workspaceLayer))return
    const owner=teamSession
    setTeamViewError('');setTeamViewBusy(true)
    try{await request('/api/views/'+teamViewSelection,{method:'DELETE'});const rows=await request<TeamView[]>('/api/views');if(teamOwnerRef.current===owner){setTeamViews(rows);setTeamViewsOwner(owner);setTeamViewSelection('')}}
    catch(e){if(teamOwnerRef.current===owner)setTeamViewError(String(e))}
    finally{setTeamViewBusy(false)}
  }
  const previousPersonalOwner=useRef(personalOwner)
  useEffect(()=>{
    // Do not retain an applied private filter across a same-tab identity change.
    if(previousPersonalOwner.current&&previousPersonalOwner.current!==personalOwner){
      setWorkspaceFiltersBySection({});setSystemPdFilter('all');setSystemProtectionFilter('all');setViewSystem('');setAreaIds([]);setFlowComponentFocus('');setFlowComponentQuery('');setSelectedFlow('');setLinkedFlowCard('');setFlowFocusOnly(false)
    }
    previousPersonalOwner.current=personalOwner
    personalMutationRef.current=null;setPersonalViewBusy(false)
    const unsubscribe=subscribePersonalViews(personalOwner,views=>{
      if(personalOwnerRef.current===personalOwner)setPersonalViews({owner:personalOwner,views})
    })
    setPersonalViews({owner:personalOwner,views:readPersonalViews(personalOwner)})
    setViewSelection('');setActivePersonalLink(null);setPersonalViewError('')
    return unsubscribe
  },[personalOwner])
  const config:PersonalViewConfig|null=(()=>{
    const common={query:workspaceQuery,kind:workspaceKind,verification:workspaceVerified}
    if(workspaceLayer==='systems')return {...common,layer:workspaceLayer,pd:systemPdFilter,protection:systemProtectionFilter}
    if(workspaceLayer==='business')return {...common,layer:workspaceLayer,areas:[...areaIds]}
    if(workspaceLayer==='infrastructure'&&(componentView==='diagram'||componentView==='registry'||componentView==='cards'))return {...common,layer:workspaceLayer,system:viewSystem,mode:componentView,group:componentGroupMode,external:showExternalDependencies,zones:zoneMode}
    if(workspaceLayer==='flows')return {...common,layer:workspaceLayer,system:viewSystem,areas:[...areaIds],mode:flowView,orientation:flowLayoutOrientation,density:flowLayoutDensity,overview:flowSystemOverview,detail:flowDetailPreference,group:groupFlowEdges,focus:flowComponentFocus,flowId:flowFocusOnly?selectedFlow:'',focusOnly:flowFocusOnly,depth:flowDepth,direction:flowDirection}
    return null
  })()
  const currentConfigKey=JSON.stringify(config)
  useEffect(()=>{
    // Keep the requested bookmark URL while the authenticated context is
    // loading. Resolving a history entry must not add another history entry.
    if(pendingPersonalView)return
    const replacePersonal=replaceRestoredPersonalUrl.current
    replaceRestoredPersonalUrl.current=false
    const nextUrl=new URL(workspaceRouteUrl(layer,viewSystem,inspectorOpen?selected:'',inspectorExpanded,layer==='flows'&&flowView==='diagram'?selectedFlow:''),window.location.origin)
    if(layer==='infrastructure'&&componentView!=='registry')nextUrl.searchParams.set('view',componentView)
    if(layer==='systems'&&viewSystem)nextUrl.searchParams.set('system',viewSystem)
    if(layer==='flows'&&flowView==='cards'&&linkedFlowCard&&linkedFlowCard===selectedFlow)nextUrl.searchParams.set('card',linkedFlowCard)
    if(layer==='flows'&&(flowView==='flows'||flowView==='sequence'))nextUrl.searchParams.set('map',flowView)
    if(layer==='systems'&&(equipmentOpen||systemsShowTechnologyInventory))nextUrl.searchParams.set('tab',equipmentOpen?'equipment':'technologies')
    if(layer==='business'&&businessView!=='registry')nextUrl.searchParams.set('view',businessView)
    if(layer==='flows'||layer==='home'||layer==='business')for(const id of areaIds)nextUrl.searchParams.append('area',id)
    if(layer==='home'&&viewSystem)nextUrl.searchParams.set('system',viewSystem)
    if(layer==='home'&&(homeEntry==='business'||homeEntry==='logical'))nextUrl.searchParams.set('map',homeEntry)
    if(layer==='home'&&homeEntry==='logical'&&logicalRegister)nextUrl.searchParams.set('view','register')
    if(layer==='home'&&homeEntry==='logical'&&viewSystem&&dependencyDirection!=='all')nextUrl.searchParams.set('dependency',dependencyDirection)
    if(layer==='home'&&homeFocusSystemId)nextUrl.searchParams.set('focus',homeFocusSystemId)
    // Preserve a direct link to a selected VM/flow while bootstrapping Topology.
    // The section router must not erase inspector-specific query parameters
    // before the Topology component can restore its selected object.
    if(layer==='topology'&&window.location.pathname===nextUrl.pathname){
      for(const key of ['component','flow']){
        const id=new URLSearchParams(window.location.search).get(key)
        if(id)nextUrl.searchParams.set(key,id)
      }
    }
    const personalId=pendingPersonalView||(activePersonalLink?.layer===layer&&savedViews.some(v=>v.id===activePersonalLink.id&&JSON.stringify(v.config)===currentConfigKey)?activePersonalLink.id:'')
    if(personalId)nextUrl.searchParams.set('personalView',personalId)
    const next=nextUrl.pathname+nextUrl.search
    if(window.location.pathname+window.location.search===next)return
    const currentRoute=parseWorkspaceRoute(window.location)
    if(replacePersonal||(location.pathname==='/'&&currentRoute.layer===layer)||(layer==='infrastructure'&&componentView==='resources'&&currentRoute.layer===layer&&!currentRoute.systemId&&new URLSearchParams(location.search).get('view')==='resources')){
      writeWorkspaceUrl(next,true)
    }else if(layer==='systems'&&currentRoute.passportId&&currentRoute.passportId===nextUrl.searchParams.get('passport')){
      writeWorkspaceUrl(next,true)
    }else{
      writeWorkspaceUrl(next)
    }
  },[layer,viewSystem,inspectorOpen,selected,inspectorExpanded,homeFocusSystemId,selectedFlow,linkedFlowCard,flowView,componentView,homeEntry,logicalRegister,dependencyDirection,areaIds,businessView,equipmentOpen,systemsShowTechnologyInventory,pendingPersonalView,activePersonalLink,currentConfigKey,personalViews,personalOwner])
  function applyPersonalView(saved:PersonalView){
    const v=saved.config
    if(v.layer!==workspaceLayer||!canOpenSection(authProfile,tokenReady,v.layer))return false
    if(('system' in v&&v.system&&!objects.some(o=>o.id===v.system))||
      (v.layer==='flows'&&((v.focus&&!infra.some(o=>o.id===v.focus))||(v.flowId&&!flows.some(f=>f.id===v.flowId))))||
      ('areas' in v&&v.areas.some(id=>!categories.some(c=>'business:'+c.id===id)&&!processes.some(p=>'business:process:'+p.id===id)))){
      setPersonalViewError('Сохранённый контекст недоступен. Вид не применён.')
      return false
    }
    if(!leaveWorkspace())return false
    setPersonalViewError('');setViewSelection(saved.id);setTeamViewSelection('')
    setWorkspaceFiltersBySection(previous=>({...previous,[v.layer]:{query:v.query,kind:v.kind,verification:v.verification}}))
    if(v.layer==='systems'){setSystemPdFilter(v.pd);setSystemProtectionFilter(v.protection);setViewSystem('');setEquipmentOpen(false);setSystemsShowTechnologyInventory(false)}
    if(v.layer==='business'){setBusinessView('registry');setAreaIds(v.areas);setViewSystem('')}
    if(v.layer==='infrastructure'){setViewSystem(v.system);setComponentView(v.mode);setComponentGroupMode(v.group);setShowExternalDependencies(v.external);setZoneMode(v.zones);setFocusedComponent('')}
    if(v.layer==='flows'){setViewSystem(v.system);setAreaIds(v.areas);setFlowView(v.mode);setFlowLayoutOrientation(v.orientation);setFlowLayoutDensity(v.density);setFlowSystemOverview(v.overview);setFlowDetailPreference(v.detail);setGroupFlowEdges(v.group);setFlowComponentFocus(v.focus);setSelectedFlow(v.flowId);setFlowFocusOnly(v.focusOnly);setFlowDepth(v.depth);setFlowDirection(v.direction);setFlowComponentQuery('')}
    setActivePersonalLink({id:saved.id,layer:v.layer})
    return true
  }
  useEffect(()=>{
    if(!pendingPersonalView||!viewCollectionsReady||tokenReady&&!authProfile||personalViews.owner!==personalOwner)return
    const latest=readPersonalViews(personalOwner)
    const saved=latest.find(v=>v.id===pendingPersonalView&&v.config.layer===workspaceLayer)
    setPersonalViews({owner:personalOwner,views:latest})
    replaceRestoredPersonalUrl.current=true
    if(!saved)setPersonalViewError('Личный вид не найден в этом браузере или недоступен.')
    else applyPersonalView(saved)
    setPendingPersonalView('')
  },[pendingPersonalView,viewCollectionsReady,tokenReady,authProfile,personalViews,personalOwner,workspaceLayer])
  // A bookmark describes a particular saved state; do not retain its ID
  // after manual navigation or filter/layout changes.
  useEffect(()=>{
    if(!activePersonalLink)return
    const saved=savedViews.find(v=>v.id===activePersonalLink.id)
    if(!saved||JSON.stringify(saved.config)!==currentConfigKey){setActivePersonalLink(null);setViewSelection('')}
  },[activePersonalLink,currentConfigKey,personalViews,personalOwner])
  function beginPersonalMutation(){
    if(!personalOwner||personalMutationRef.current)return null
    const operation={owner:personalOwner,id:Symbol()}
    personalMutationRef.current=operation;setPersonalViewBusy(true)
    return operation
  }
  const personalMutationCurrent=(operation:{owner:string;id:symbol})=>personalOwnerRef.current===operation.owner&&personalMutationRef.current===operation
  function finishPersonalMutation(operation:{owner:string;id:symbol}){
    if(personalMutationRef.current===operation){personalMutationRef.current=null;setPersonalViewBusy(false)}
  }
  async function saveCurrentView(){
    if(!personalOwner||!config||!validConfig(config)||!viewCollectionsReady||personalMutationRef.current)return
    const name=window.prompt('Название представления (например, Только критичные потоки)')
    if(!name?.trim())return
    const title=name.trim().slice(0,80),operation=beginPersonalMutation()
    if(!operation)return
    try{
      const changed=await mutatePersonalViews(operation.owner,()=>personalMutationCurrent(operation),latest=>{
        const existing=latest.find(v=>v.name===title&&v.config.layer===config.layer)
        if(!existing&&latest.length>=PERSONAL_VIEW_LIMIT)throw new PersonalViewCapacityError()
        const view:PersonalView={id:existing?.id||crypto.randomUUID(),name:title,config}
        return {views:[...latest.filter(v=>v.id!==view.id),view],result:view}
      })
      if(changed&&personalMutationCurrent(operation)){
        const view=changed.result
        setPersonalViews({owner:operation.owner,views:readPersonalViews(operation.owner)})
        setViewSelection(view.id);setActivePersonalLink({id:view.id,layer:view.config.layer});setPersonalViewError('');setNotice('Представление сохранено в этом браузере')
      }
    }catch(error){if(personalMutationCurrent(operation))setPersonalViewError(error instanceof PersonalViewCapacityError?'Достигнут лимит 30 личных видов. Удалите ненужный или обновите существующий.':'Не удалось сохранить представление в браузере')}
    finally{finishPersonalMutation(operation)}
  }
  function selectSavedView(id:string){
    if(!id){setViewSelection('');setActivePersonalLink(null);return}
    const latest=readPersonalViews(personalOwner)
    const saved=latest.find(v=>v.id===id&&v.config.layer===workspaceLayer)
    setPersonalViews({owner:personalOwner,views:latest})
    if(saved&&viewCollectionsReady)applyPersonalView(saved)
    else if(!saved){setViewSelection('');setActivePersonalLink(null);setPersonalViewError('Личный вид не найден в этом браузере или недоступен.')}
  }
  async function deleteSavedView(){
    if(!personalOwner||!activeSavedViews.some(v=>v.id===viewSelection)||personalMutationRef.current)return
    const id=viewSelection,operation=beginPersonalMutation()
    if(!operation)return
    try{
      const changed=await mutatePersonalViews(operation.owner,()=>personalMutationCurrent(operation),latest=>({views:latest.filter(v=>v.id!==id),result:id}))
      if(changed&&personalMutationCurrent(operation)){
        setPersonalViews({owner:operation.owner,views:readPersonalViews(operation.owner)})
        setViewSelection('');setActivePersonalLink(null);setPersonalViewError('')
      }
    }catch{if(personalMutationCurrent(operation))setPersonalViewError('Не удалось удалить представление')}
    finally{finishPersonalMutation(operation)}
  }
  const selectedPersonalView=activeSavedViews.find(v=>v.id===viewSelection)
  const activeSystemFilters=[workspaceKind!=='all',systemPdFilter!=='all',systemProtectionFilter!=='all'].filter(Boolean).length
  const workspaceFilters=<div className="workspaceFilters workspaceFiltersCompact">
    <input aria-label="Фильтр по названию" placeholder="Поиск по разделу…" value={workspaceQuery} onChange={e=>setWorkspaceQuery(e.target.value)}/>
    {layer==='systems'&&<button type="button" className="mobileSystemsFilterToggle" aria-expanded={systemFiltersOpen} aria-controls="systems-security-filters" onClick={()=>setSystemFiltersOpen(open=>!open)}>
      Фильтры{activeSystemFilters>0?' · '+activeSystemFilters:''}
    </button>}
    {layer==='systems'&&!equipmentOpen&&!systemsShowTechnologyInventory&&tokenReady&&canOpenSection(authProfile,tokenReady,'systems')&&<button type="button" className="systemQualityToggle" aria-label={qualityOpen?'Скрыть качество CMDB':'Качество данных CMDB'} aria-expanded={qualityOpen} onClick={()=>{
      if(qualityOpen){
        const portfolio=document.querySelector('.cmdbPortfolioPanel')
        if(portfolio?.matches('[data-workspace-save-pending="true"]'))return
        if(portfolio?.matches('[data-workspace-draft="true"]')&&!window.confirm('Не сохранять причину настройки портфеля?'))return
      }
      setQualityOpen(v=>!v)
    }}>{qualityOpen?'Скрыть качество':'Качество CMDB'}</button>}
    {(layer==='systems'||layer==='infrastructure')&&<select aria-label="Фильтр типа объекта" value={workspaceKind} onChange={e=>setWorkspaceKind(e.target.value)}><option value="all">Все типы</option>{Array.from(new Set((layer==='systems'?objects:infra).map(x=>x.kind))).sort().map(k=><option key={k} value={k}>{cmdbKinds.find(kind=>kind.id===k)?.label||({system:'Информационная система',vm:'Виртуальная машина',database:'База данных',application:'Приложение',service:'Сервис',server:'Сервер',queue:'Очередь'} as Record<string,string>)[k]||k}</option>)}</select>}
    {layer==='flows'&&<select aria-label="Фильтр достоверности" value={workspaceVerified} onChange={e=>setWorkspaceVerified(e.target.value)}><option value="all">Все статусы</option><option value="draft">Черновик</option><option value="assumed">Предположение</option><option value="verified">Подтверждено</option></select>}
    <button type="button" onClick={()=>{setWorkspaceQuery('');setWorkspaceKind('all');setWorkspaceVerified('all');if(layer==='systems'){setSystemPdFilter('all');setSystemProtectionFilter('all')}}} disabled={!workspaceQuery&&workspaceKind==='all'&&workspaceVerified==='all'&&(layer!=='systems'||(systemPdFilter==='all'&&systemProtectionFilter==='all'))}>Сбросить</button>
    <div className="workspaceViewMenu"><button type="button" aria-expanded={viewsMenuOpen} aria-controls="workspace-view-options" onClick={()=>setViewsMenuOpen(v=>!v)}>Сохранённые виды {viewsMenuOpen?'▴':'▾'}</button>
    {viewsMenuOpen&&<div id="workspace-view-options" className="workspaceViewOptions"><label>Личный вид<select aria-label="Сохранённое представление" value={selectedPersonalView?viewSelection:''} disabled={!personalOwner||!viewCollectionsReady||personalViewBusy} onChange={e=>selectSavedView(e.target.value)}><option value="">Выбрать…</option>{activeSavedViews.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label><div className="workspaceViewActions"><button type="button" onClick={saveCurrentView} disabled={!personalOwner||!config||!viewCollectionsReady||personalViewBusy}>Сохранить вид</button><button type="button" disabled={!selectedPersonalView||personalViewBusy} onClick={deleteSavedView}>Удалить вид</button></div>{personalViewBusy&&<small role="status">Сохранение личных видов…</small>}{selectedPersonalView&&<small><a href={personalViewUrl(selectedPersonalView)} onClick={e=>{e.preventDefault();selectSavedView(selectedPersonalView.id)}}>Ссылка на личный вид</a> · только в этом браузере</small>}{!personalOwner&&<small>Личные виды доступны при персональном входе или в отдельном браузерном режиме.</small>}{hasUnownedViews()&&<small>Прежние виды без владельца сохранены отдельно и не перенесены автоматически.</small>}
    <label>Вид команды (общие фильтры)<select aria-label="Командное представление" value={visibleTeamViews.some(v=>v.id===teamViewSelection&&v.layer===workspaceLayer)?teamViewSelection:''} disabled={!teamCanRead||teamViewBusy} onChange={e=>applyTeamView(e.target.value)}><option value="">Выбрать…</option>{visibleTeamViews.filter(v=>v.layer===workspaceLayer).map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>{teamCanWrite&&<div className="workspaceViewActions"><button type="button" disabled={teamViewBusy} onClick={saveTeamView}>Сохранить для команды</button><button type="button" disabled={teamViewBusy||!visibleTeamViews.some(v=>v.id===teamViewSelection&&v.layer===workspaceLayer)} onClick={removeTeamView}>Удалить общий вид</button></div>}{teamViewError&&<small role="status">{teamViewError}</small>}</div>}</div>{personalViewError&&<small role="alert">{personalViewError}</small>}
  </div>
    const segmentName=(id:string|null)=>segments.find(s=>s.id===id)?.name||'Не указано'
  const zones=Array.from(new Set(scopedItems.map(i=>nics.find(n=>n.item_id===i.id)?.zone_id||String(i.details.security_zone||'Зона неизвестна'))))
  // The filters control visibility; the same complete local graph determines
  // coordinates in the viewer and editor. External nodes do not reflow it.
  const componentEdges=flows.map(f=>({source:f.source_id,target:f.target_id}))
  const drillPositions=compactComponentLayout([...localIds],componentEdges)
  const savedComponentPoint=(id:string)=>draggedComponentPositions[id]||boardViewLayout[id]||componentCanvasPositions[viewSystem]?.[id]
  if(externalIds.size){
    const cardWidth=Number(diagramCardStyle().width)
    let right=0
    for(const id of localIds)right=Math.max(right,(savedComponentPoint(id)||drillPositions[id]).x+cardWidth)
    for(const [id,rect] of Object.entries(boardViewLayout))
      if(id.startsWith('network:')&&rect.width)right=Math.max(right,rect.x+rect.width)
    for(const [id,point] of Object.entries(compactComponentLayout([...externalIds],componentEdges)))
      drillPositions[id]={x:right+35+point.x,y:point.y}
  }
  const visibleFlowIds=flowComponentFocus?scopedFlowIds(flowComponentFocus,flows.filter(filterFlow),flowDepth,flowDirection):new Set<string>()
  const registryItems=infra.filter(filterInfra).sort((a,b)=>registrySort==='system'?(objects.find(o=>o.id===a.system_id)?.name||'').localeCompare(objects.find(o=>o.id===b.system_id)?.name||'','ru'):String(registrySort==='kind'?a.kind:a.name).localeCompare(String(registrySort==='kind'?b.kind:b.name),'ru'))
  const componentEmptyMessage=workspaceQuery||workspaceKind!=='all'
    ?'Компоненты не найдены по выбранным фильтрам.'
    :viewSystem?'В выбранной ИС пока нет компонентов.':'Компоненты пока не добавлены.'
  const componentEmptyState=<p className="componentRegistryEmptyState" role="status">{componentEmptyMessage}</p>
  function exportRegistryCsv(){
    const columns=['ID','Название','Тип','Система','Описание','Контур','Владелец','Ответственный','SLA','Зона безопасности','ОС','Версия','Хост','IP','Примечания']
    const rows=registryItems.map(i=>[i.id,i.name,i.kind,objects.find(o=>o.id===i.system_id)?.name||'',i.description,...['environment','owner','responsible','sla','security_zone','os','version','hostname','ip_address','network_notes'].map(k=>String(i.details[k]??''))])
    const escapeCsv=(v:string)=>'"'+v.replace(/"/g,'""')+'"'
    const csv='\uFEFF'+[columns,...rows].map(row=>row.map(v=>escapeCsv(String(v))).join(';')).join('\r\n')
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='architecture-registry.csv';a.click();URL.revokeObjectURL(url)
  }
  async function applyRegistryBulk(){
    const ids=registrySelected.filter(id=>infra.some(i=>i.id===id));if(!ids.length)return
    if(!window.confirm('Изменить поле у '+ids.length+' компонентов?'))return
    setRegistryBulkBusy(true);setError('')
    let updated=0
    try{for(const id of ids){const item=infra.find(i=>i.id===id);if(!item)continue;await request('/api/infra/'+id,{method:'PUT',body:JSON.stringify({system_id:item.system_id,parent_id:item.parent_id,kind:item.kind,name:item.name,description:item.description,details:{...item.details,[registryBulkField]:registryBulkValue}})});updated++}
      setNotice('Обновлено компонентов: '+updated);setRegistrySelected([]);setInfra(await request<Infra[]>('/api/infra'))
    }catch(e){setError('Обновлено '+updated+' из '+ids.length+'. '+String(e));setInfra(await request<Infra[]>('/api/infra'))}finally{setRegistryBulkBusy(false)}
  }
  const componentQuality=infra.filter(filterInfra).map(i=>{
    const issues:string[]=[]
    if(!i.description?.trim())issues.push('Нет описания')
    if(!String(i.details.environment||'').trim())issues.push('Не указана среда')
    if(!String(i.details.security_zone||'').trim())issues.push('Не указана зона безопасности')
    if(!flows.some(f=>f.source_id===i.id||f.target_id===i.id))issues.push('Нет потоков данных')
    if(!nics.some(n=>n.item_id===i.id))issues.push('Нет сетевых интерфейсов')
    return {item:i,issues}
  })
  const incompleteComponents=componentQuality.filter(x=>x.issues.length>0)
  const componentQualityDetails=<details className="workspaceDisclosure componentQualityDetails">
    <summary><span>Качество данных · {incompleteComponents.length} с замечаниями</span>
      <small>Полнота реестра: {componentQuality.length-incompleteComponents.length} из {componentQuality.length} без замечаний</small>
    </summary>
    <section className="qualityAudit"><p className="hint">Проверяются описание, среда, зона безопасности, сетевой интерфейс и потоки. Отсутствие интерфейса или потока может быть допустимым.</p><details><summary>Компоненты с замечаниями ({incompleteComponents.length})</summary>{incompleteComponents.map(({item,issues})=><div className="qualityAuditRow" key={item.id}><button type="button" onClick={()=>{setComponentInspectId(item.id);setComponentInspectTab('passport')}}>{item.name}</button><small>{issues.join(' · ')}</small></div>)}</details></section>
  </details>
  const hasAreaScope=areaIds.length>0&&(layer==='flows'||(layer==='home'&&homeEntry==='business')||(layer==='business'&&businessView==='map'))
  const scopedFlowRegistry=layer==='flows'&&hasAreaScope
  useEffect(()=>{
    if(!hasAreaScope){setRegistryRegions(null);return}
    let current=true
    request<{group_key:string;members:string[]}[]>('/api/diagrams/layer-regions').then(rows=>{
      if(current)setRegistryRegions(Object.fromEntries(rows.map(row=>[row.group_key,row.members])))
    }).catch(()=>{if(current)setRegistryRegions({})})
    return ()=>{current=false}
  },[hasAreaScope,mapNavigationLocked,tokenReady])
  const allowedFlowSystems=new Set<string>()
  if(hasAreaScope&&registryRegions){
    for(const id of areaIds){
      const saved=registryRegions[id]
      if(saved){for(const member of saved)allowedFlowSystems.add(member);continue}
      const processIds=new Set(processes.filter(p=>id==='business:'+p.category_id||id==='business:process:'+p.id).map(p=>p.id))
      for(const link of businessLinks)if(processIds.has(link.process_id))allowedFlowSystems.add(link.system_id)
    }
  }
  const allowedComponents=new Set(infra.filter(i=>allowedFlowSystems.has(i.system_id)).map(i=>i.id))
  const visibleFlows=flows.filter(f=>!scopedFlowRegistry||(allowedComponents.has(f.source_id)&&allowedComponents.has(f.target_id))).filter(filterFlow).filter(f=>!flowComponentFocus||visibleFlowIds.has(f.id))
  // Only an actually visible flow may restrict graph nodes. A stale selectedFlow must never blank the canvas.
  const activeSelectedFlow=visibleFlows.find(f=>f.id===selectedFlow)
  const selectedFlowHiddenByScope=Boolean(selectedFlow&&flows.some(f=>f.id===selectedFlow)&&!activeSelectedFlow)
  const renderedFlows=flowFocusOnly&&activeSelectedFlow?[activeSelectedFlow]:visibleFlows
  const renderedFlowComponentIds=new Set(renderedFlows.flatMap(f=>[f.source_id,f.target_id]))
  const nodeFocusId=renderedFlowComponentIds.has(highlightedFlowComponent)?highlightedFlowComponent:
    renderedFlowComponentIds.has(flowComponentFocus)?flowComponentFocus:''
  const highlightedFlowNodes=new Set<string>(
    activeSelectedFlow?[activeSelectedFlow.source_id,activeSelectedFlow.target_id]:
      nodeFocusId?[nodeFocusId,...renderedFlows.flatMap(f=>f.source_id===nodeFocusId?[f.target_id]:f.target_id===nodeFocusId?[f.source_id]:[])]:[]
  )
  const flowViewportFocusIds=activeSelectedFlow?[activeSelectedFlow.source_id,activeSelectedFlow.target_id]:
    flowComponentFocus?[...renderedFlowComponentIds]:nodeFocusId?[...highlightedFlowNodes]:[]
  const unverifiedFlows=visibleFlows.filter(f=>!f.verification||!['verified','confirmed','подтверждено','подтверждён','проверено'].includes(f.verification.trim().toLowerCase()))
  const incompleteFlows=visibleFlows.filter(f=>!f.data_description?.trim()||!f.protocol?.trim()||!f.port?.trim()||!f.security?.trim())
  function exportVisibleFlowsCsv(){
    const columns=['ID','Название','Источник','Получатель','Данные','Протокол','Порт','Защита','Периодичность','Достоверность']
    const rows=visibleFlows.map(f=>[f.id,f.name,infra.find(i=>i.id===f.source_id)?.name||f.source_id,infra.find(i=>i.id===f.target_id)?.name||f.target_id,f.data_description,f.protocol,f.port,f.security,f.schedule,f.verification])
    const escapeCell=(value:unknown)=>'"'+String(value??'').replace(/"/g,'""')+'"'
    const csv='\uFEFF'+[columns,...rows].map(row=>row.map(escapeCell).join(';')).join('\r\n')
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
    const link=document.createElement('a')
    link.href=url
    link.download='architecture-hub-flows-'+new Date().toISOString().slice(0,10)+'.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const flowLayoutGaps=flowLayoutDensity==='compact'?[265,125]:flowLayoutDensity==='spacious'?[425,220]:[330,175]
  // Use the same balanced grid as Overview. Long dependency chains must not become offscreen strips.
  const flowBasePositions=overviewGridPositions(
    infra.filter(i=>renderedFlowComponentIds.has(i.id)).map(i=>i.id),
    flowLayoutGaps[0],flowLayoutGaps[1])
  const flowPositions=flowLayoutOrientation==='vertical'?Object.fromEntries(Object.entries(flowBasePositions).map(([id,p])=>[id,{x:p.y,y:p.x}])):flowBasePositions
  const flowSystemIds=[...new Set(visibleFlows.flatMap(f=>[infra.find(i=>i.id===f.source_id)?.system_id,infra.find(i=>i.id===f.target_id)?.system_id]).filter((id):id is string=>Boolean(id)))]
  const flowSystemEdges=visibleFlows.map(f=>({flow:f,source:infra.find(i=>i.id===f.source_id)?.system_id,target:infra.find(i=>i.id===f.target_id)?.system_id})).filter((x):x is {flow:Flow;source:string;target:string}=>Boolean(x.source&&x.target&&x.source!==x.target))
  const flowSystemPositions=overviewGridPositions(flowSystemIds)
  const flowOverviewPositions=flowLayoutOrientation==='vertical'?Object.fromEntries(Object.entries(flowSystemPositions).map(([id,p])=>[id,{x:p.y,y:p.x}])):flowSystemPositions
  const overviewPairs=[...new Set(flowSystemEdges.map(x=>x.source+'|'+x.target))]
  const editorLocalIds=new Set(infra.filter(i=>i.system_id===viewSystem).map(i=>i.id))
  const editorFlowNodeIds=new Set([...editorLocalIds,...flows.filter(f=>editorLocalIds.has(f.source_id)||editorLocalIds.has(f.target_id)).flatMap(f=>[f.source_id,f.target_id])])
  const effectiveFlowOverview=shouldShowSystemsOverview(visibleFlows,flowSystemIds.length,Boolean(viewSystem),Boolean(flowComponentFocus),flowDetailPreference,flowSystemOverview)

  const adjacent=new Set([focusedComponent])
  for(const f of scopedFlows){if(f.source_id===focusedComponent)adjacent.add(f.target_id);if(f.target_id===focusedComponent)adjacent.add(f.source_id)}
  const focusActive=!!focusedComponent&&scopedIds.has(focusedComponent)
  const impacted=impactMode&&focusActive?downstreamImpact(focusedComponent,scopedFlows,scopedIds):new Set<string>()
  const visibleFocus=impactMode?new Set([focusedComponent,...impacted]):adjacent
  const impactPaths=impactMode&&focusActive?impactRoutes(focusedComponent,scopedFlows,scopedIds):[]
  const drillNodes:Node[] = scopedItems.map((i,n)=>({id:i.id,type:'readonlyFlowNode',position:(savedComponentPoint(i.id)||drillPositions[i.id]||{x:(n%4)*260,y:Math.floor(n/4)*155}),data:{label:<DiagramComponentLabel name={i.name} kind={i.kind} subtitle={objects.find(o=>o.id===i.system_id)?.name||'ИС не указана'} detail={i.kind+' · '+String(i.details.environment||'Среда не задана')} purpose={i.description?.trim()||String(i.details.purpose||i.details.role||'Назначение не описано')} external={externalIds.has(i.id)} onInspect={()=>{setComponentDraftOwner('');setComponentInspectId(i.id);setComponentInspectTab('passport')}}/>},style:diagramCardStyle({background:i.details.environment==='TEST'?'#fff5e7':viewMode==='security'?'#eaf5f2':'#ffffff',border:i.id===focusedComponent?'1px solid var(--hub-accent)':externalIds.has(i.id)?'2px dashed #c48a4d':'1px solid var(--hub-line)',boxShadow:i.id===focusedComponent?'inset 0 0 0 1px var(--hub-accent)':undefined,opacity:focusActive&&!visibleFocus.has(i.id)?0.28:1})}))
  // Multiple technical flows between the same components share one visual lane.
  // Resolve the exact directed anchor bundle on selection; never choose an arbitrary peer.
  const flowAnchorFor=(flow:Flow):FlowPortPair=>{
    const saved=boardViewFlowAnchors[flow.id]
    if(saved)return saved
    const a=drillNodes.find(n=>n.id===flow.source_id)?.position||{x:0,y:0}
    const b=drillNodes.find(n=>n.id===flow.target_id)?.position||{x:0,y:0}
    return autoFlowPorts({x:a.x+120,y:a.y+55},{x:b.x+120,y:b.y+55})
  }
  const drillFlowGroups=new Map<string,Flow[]>()
  for(const flow of visibleDrillFlows){
    const anchor=flowAnchorFor(flow)
    const pair=[flow.source_id,flow.target_id,anchor.source_handle,anchor.target_handle].join('|')
    drillFlowGroups.set(pair,[...(drillFlowGroups.get(pair)||[]),flow])
  }
  function closeDrillBundle(restoreFocus=false){
    const trigger=drillBundleTrigger.current
    drillBundleTrigger.current=null
    setDrillBundle(null)
    // The arrow is outside the closing panel and already exists in the DOM.
    // Restore synchronously: a delayed frame can steal focus from the next
    // keyboard target or even use a trigger belonging to a newer selection.
    if(restoreFocus&&trigger?.isConnected)trigger.focus({preventScroll:true})
  }
  function selectDrillEdge(pair:string){
    const group=drillFlowGroups.get(pair)
    if(!group?.length||!mayLeaveComponentPassport())return
    setComponentDraftOwner('')
    const edgeId='flow-pair:'+pair
    drillBundleTrigger.current=Array.from(document.querySelectorAll<HTMLButtonElement>('.miniArchitecture button[data-edge-id]')).find(el=>el.dataset.edgeId===edgeId)||null
    setComponentInspectId('');setSelectedFlow('');setFocusedComponent('')
    setDrillBundle({pair,system:viewSystem,ids:group.map(f=>f.id).sort()})
  }
  const drillEdges:Edge[]=Array.from(drillFlowGroups.entries()).map(([pair,pairFlows])=>{
    const first=pairFlows[0]
    const highlighted=impactMode?(visibleFocus.has(first.source_id)&&impacted.has(first.target_id)):(first.source_id===focusedComponent||first.target_id===focusedComponent)
    const reciprocal=visibleDrillFlows.some(f=>f.source_id===first.target_id&&f.target_id===first.source_id)
    const protocol=[first.protocol,first.port].filter(Boolean).join(':')
    const caption=pairFlows.length>1?flowCountLabel(pairFlows.length):protocol||'Поток данных'
    const anchor=flowAnchorFor(first)
    return {id:'flow-pair:'+pair,source:first.source_id,target:first.target_id,sourceHandle:anchor.source_handle,targetHandle:anchor.target_handle,type:'obstacle-aware',
      data:{reciprocal,caption,flowIds:pairFlows.map(f=>f.id),onSelect:()=>selectDrillEdge(pair),fullCaption:(pairFlows.length===1?(first.name||caption):caption)+' · '+(infra.find(i=>i.id===first.source_id)?.name||first.source_id)+' → '+(infra.find(i=>i.id===first.target_id)?.name||first.target_id)+' · '+anchor.source_handle+' / '+anchor.target_handle,labelOffsetY:0},
      label:reciprocal?undefined:caption,
      style:{stroke:focusActive&&highlighted?'#166cc2':pairFlows.some(f=>f.security==='unknown')?'#d58c40':'#369279',
        strokeWidth:focusActive&&highlighted?2:1.8,opacity:focusActive&&!highlighted?0.2:1},
      labelStyle:{fontSize:11,fontWeight:600},labelBgStyle:{fill:'#ffffff',fillOpacity:0.95},
      labelBgPadding:[7,4],markerEnd:{type:MarkerType.ArrowClosed,width:13,height:13,color:focusActive&&highlighted?'#166cc2':pairFlows.some(f=>f.security==='unknown')?'#d58c40':'#369279'}}
  })

  const groupedDrillPositions=groupedComponents?dependencyLayout(groupedComponents.nodes.map(n=>n.id),groupedComponents.edges,285,175):{}
  const groupedDrillNodes:Node[]=groupedComponents?.nodes.map((group,index)=>({id:group.id,position:groupedDrillPositions[group.id]||{x:(index%3)*300,y:Math.floor(index/3)*180},data:{label:<DiagramNodeLabel name={group.label} kind="container" subtitle={group.memberIds.length+' компонентов'}/>},style:diagramCardStyle()}))||[]
  const groupedDrillEdges:Edge[]=groupedComponents?.edges.map(edge=>({id:edge.id,source:edge.source,target:edge.target,type:'smoothstep',label:String(edge.count)+' потоков',style:{stroke:'#64748b',strokeWidth:1.6},labelStyle:{fontSize:11},markerEnd:{type:MarkerType.ArrowClosed,width:13,height:13}}))||[]
  // The read-only diagram must retain saved VRF/VLAN/zone rectangles, including
  // independent networks without NIC membership. A group is presentation only.
  const networkDepth=(key:string)=>{
    let depth=0,current=boardViewLayout[key]?.parent_id,seen=new Set([key])
    while(current&&!seen.has(current)&&depth<15){seen.add(current);depth++;current=boardViewLayout[current]?.parent_id}
    return depth
  }
  const viewNetworkNodes:Node[]=Object.entries(boardViewLayout).flatMap(([key,geometry])=>{
    if(!key.startsWith('network:')||typeof geometry.width!=='number'||!Number.isFinite(geometry.width)||geometry.width<=0||
      typeof geometry.height!=='number'||!Number.isFinite(geometry.height)||geometry.height<=0)return []
    const network=segments.find(n=>n.id===key.slice('network:'.length))
    if(!network)return []
    return [{id:key,position:{x:geometry.x,y:geometry.y},zIndex:-10+networkDepth(key),
      // Saved frame dimensions are already known on reload. Do not hide the
      // frame while waiting for an asynchronous React Flow measurement.
      initialWidth:geometry.width,initialHeight:geometry.height,
      draggable:false,selectable:false,connectable:false,
      data:{label:<div className="boardNetworkLabel"><strong>{network.name} · {network.kind.toUpperCase()}</strong>{geometry.parent_id&&<small>Внутри {segments.find(n=>'network:'+n.id===geometry.parent_id)?.name||'сети'}</small>}</div>},
      style:{width:geometry.width,height:geometry.height,background:network.kind==='vlan'?'#e6f7efad':network.kind==='vrf'?'#dbeafe88':'#f1f5f9aa',
        border:network.kind==='vlan'?'2px dashed #2c8d68':network.kind==='vrf'?'2px dashed #2563eb':'2px dashed #64748b',borderRadius:9,boxSizing:'border-box',pointerEvents:'none',textAlign:'left',padding:12,fontSize:13,color:'#1e40af'}}]
  })
  const renderedDrillNodes=isComponentGroupOverview?groupedDrillNodes:isComponentGroupDetail?drillNodes.filter(n=>groupMemberIds.has(n.id)):[...viewNetworkNodes,...drillNodes]
  const renderedDrillEdges=isComponentGroupOverview?groupedDrillEdges:isComponentGroupDetail?drillEdges.filter(e=>groupMemberIds.has(e.source)&&groupMemberIds.has(e.target)):drillEdges
  const bundleMembers=drillBundle&&drillBundle.system===viewSystem&&layer==='infrastructure'&&componentView==='diagram'&&(!diagramEditMode||!!effectiveComponentGroupMode)
    &&renderedDrillEdges.some(edge=>edge.id==='flow-pair:'+drillBundle.pair)?drillFlowGroups.get(drillBundle.pair):undefined
  const bundleValid=!!bundleMembers&&bundleMembers.length>0&&bundleMembers.map(f=>f.id).sort().join('|')===drillBundle?.ids.join('|')
  useEffect(()=>{if(drillBundle&&!bundleValid)setDrillBundle(null)},[drillBundle,bundleValid])
  const canWrite=(resource:PermissionLayer)=>canAccess(authProfile,tokenReady,resource,'write')
  const canSee=(section:Section)=>canOpenSection(authProfile,tokenReady,section)
  const currentWriteLayer=sectionWriteLayer(layer)
  const canEditFlowAttributes=tokenReady&&canWrite('flows')
  const canSeedFlowAttributes=canEditFlowAttributes&&openAccess&&authProfile?.auth_kind==='open_access'
  const isReadOnly=tokenReady&&authProfile&&currentWriteLayer&&canSee(layer)&&!canWrite(currentWriteLayer)
  const modalOpen=authOpen||userManagerOpen||changePasswordOpen||kisOpen||Boolean(passportEditId)||Boolean(componentInspectId)||createObjectOpen||Boolean(registryOpen)
  useEffect(()=>{
    if(!modalOpen)return
    setViewsMenuOpen(false)
    document.querySelectorAll<HTMLDetailsElement>('details.layerActions[open], details.mobileSectionMenu[open], details.registryColumnPicker[open]').forEach(menu=>{menu.open=false})
  },[modalOpen,authOpen,kisOpen,passportEditId,componentInspectId,createObjectOpen,registryOpen])
  const diagramEditing=(layer==='infrastructure'&&componentView==='diagram'&&diagramEditMode)||(layer==='flows'&&flowView==='diagram'&&flowEditMode)
  const flowMapActive=layer==='flows'&&(flowView==='flows'||flowView==='sequence')
  const navSection=layer==='infrastructure'?'systems':layer==='flows'?'home':layer
  const relationType=layer==='flows'?'flows':homeEntry
  function resetWorkspacePanels(){
    setQualityOpen(false);setCmdbPassportId('');setInspectorOpen(false);setInspectorExpanded(false);setPanelTab('overview')
    setSelected('');setSelectedFlow('');setLinkedFlowCard('');setNetworkDetailId('');setProcessDetailId('')
    setBusinessPassportId('');setBusinessEditorOpen(false);setSystemDataId('')
    setFlowDataOpen(false);setNetworkPathOpen(false);setComponentInspectId('')
    setComponentDraftOwner('');setPassportEditId('');closeRegistryEditor()
    setKisOpen(false);setCreateObjectOpen(false);setEditorOpen(false);setResourceCreateSystem('');setInventoryAssetId('');setViewsMenuOpen(false);setRegistrySelected([])
    setNetworkMatrix(false)
    setExpandedFlowPair('');setDrillBundle(null);setFlowFocusOnly(false);setFlowComponentFocus('');setHighlightedFlowComponent('')
    setDiagramEditMode(false);setFlowEditMode(false);setBoardHasPendingChanges(false)
  }
  function leaveWorkspace(){
    if(document.querySelector('[data-workspace-save-pending="true"]'))return false
    const hasDraft=(registryOpen&&registryDirty)||componentDraftChanged()||
      document.querySelector('[data-workspace-draft="true"]')
    if(hasDraft&&!window.confirm('В редакторе есть несохранённые изменения. Перейти без сохранения?'))return false
    if(diagramEditing&&boardHasPendingChanges&&!window.confirm('Выйти из редактора? Черновик сохранится в этом браузере.'))return false
    resetWorkspacePanels()
    return true
  }
  function openSection(id:Section){
    if(pendingPersonalView){setPendingPersonalView('');setPersonalViewError('')}
    if(id==='flows'){openFlowWorkspace('',false);return}
    if(!leaveWorkspace())return
    if(id==='home'||id==='systems')setViewSystem('')
    if(id==='home'){
      setHomeEntry('business')
      setHomeFocusSystemId('')
      setFlowComponentFocus('')
      setLayer('home')
    }else{
      if(id==='systems'){setSystemsShowTechnologyInventory(false);setEquipmentOpen(false)}
      setLayer(id)
    }
  }
  function openSystemDependencies(id:string){
    if(!leaveWorkspace())return
    setViewSystem(id)
    setHomeFocusSystemId('')
    setHomeEntry('logical')
    setLogicalRegister(false)
    setDependencyDirection('all')
    setLayer('home')
  }
  function selectRelationType(mode:'business'|'flows'|'logical'){
    if(mode===relationType||mapNavigationLocked||!leaveWorkspace())return
    if(mode==='flows'){
      setLayer('flows');setFlowView('flows')
    }else{
      setHomeEntry(mode);setLayer('home')
    }
  }
  function openFlowCard(id:string){
    if(!leaveWorkspace())return
    setWorkspaceFiltersBySection(previous=>({...previous,flows:{query:'',kind:'all',verification:'all'}}))
    const flow=flows.find(item=>item.id===id)
    if(flow&&viewSystem&&!scopedIds.has(flow.source_id)&&!scopedIds.has(flow.target_id))setViewSystem('')
    if(flow&&scopedFlowRegistry&&(!allowedComponents.has(flow.source_id)||!allowedComponents.has(flow.target_id)))setAreaIds([])
    setFlowView('cards');setLayer('flows');setSelectedFlow(id);setLinkedFlowCard(id)
  }
  function openDemoSystem(){
    if(tokenReady||!leaveWorkspace())return
    setViewSystem('');setLayer('systems');setSystemsShowTechnologyInventory(false);setEquipmentOpen(false)
    setSelected(publicDemoJourney.systemId);setInspectorOpen(true)
  }
  function openDemoProcess(){
    if(tokenReady||!leaveWorkspace())return
    setBusinessView('registry');setLayer('business');setBusinessPassportId(publicDemoJourney.processId)
  }
  function openFlowWorkspace(id:string,edit:boolean){
    if(!leaveWorkspace())return
    setViewSystem(id);setFlowComponentFocus('');setSelectedFlow('');setExpandedFlowPair('')
    setFlowFocusOnly(false);setFlowEditMode(edit);setFlowView(edit?'diagram':'cards')
    setFlowDetailPreference('components');setInspectorOpen(false);setLayer('flows')
  }
  const registryEditName=registryOpen==='network'
    ? segments.find(segment=>segment.id===networkEditId)?.name
    : flows.find(flow=>flow.id===flowEditId)?.name
  const showNetworkMatrix=networkMatrix&&canSee('networks')&&canSee('infrastructure')
  const currentNetwork=segments.find(segment=>segment.id===networkDetailId)
  const networkInterfaces=currentNetwork?nics.filter(n=>[n.zone_id,n.vrf_id,n.vlan_id].includes(currentNetwork.id)):[]
  const currentProcess=processes.find(process=>process.id===processDetailId)
  const currentFlow=visibleFlows.find(flow=>flow.id===selectedFlow)
  const filteredNetworks=segments.filter(segment=>
    (networkTypeFilter==='all'||segment.kind===networkTypeFilter)&&
    [segment.name,segment.description].join(' ').toLowerCase().includes(networkFilter.toLowerCase())
  ).sort((a,b)=>a.kind.localeCompare(b.kind)||a.name.localeCompare(b.name))
  const linkedProcesses=processes.filter(process=>businessLinks.some(link=>link.process_id===process.id&&link.system_id===selected))
  const scopedBusinessProcesses=processes.filter(process=>processInBusinessAreas(process,areaIds))
  const processRows=categories.flatMap(category=>orderedBusinessProcesses(scopedBusinessProcesses.filter(process=>
    process.category_id===category.id&&[process.name,process.description,category.name].join(' ').toLowerCase().includes(workspaceQuery.toLowerCase())
  ),businessPassports).map(row=>({...row,category})))
  const componentScopeControls=<div className={componentView==='resources'?'viewHead resourceScopeHead':'viewHead'}>{componentView==='resources'&&<label htmlFor="component-system-filter">Карта ИС</label>}<select id="component-system-filter" aria-label="Система компонентов" value={viewSystem} onChange={e=>{setViewSystem(e.target.value);setFocusedComponent('');setExpandedComponentGroup('')}}>{(componentView!=='resources'||!viewSystem)&&<option value="">{componentView==='resources'?'Выберите ИС':'Все системы'}</option>}{(componentView==='resources'?resourceSystems:objects).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>{componentView==='resources'&&componentQualityDetails}{componentView!=='resources'&&<div className="viewSwitch" role="group" aria-label="Представление компонентов">{([['diagram','Схема'],['registry','Реестр'],['cards','Карточки'],['composition','Размещение']] as const).map(([id,label])=><button key={id} aria-pressed={componentView===id} onClick={()=>{if(componentView!==id&&leaveWorkspace())setComponentView(id)}}>{label}</button>)}</div>}{componentView==='diagram'&&<>{drill&&<label className="componentGroupSelector">Группировка <select aria-label="Группировка компонентов" value={componentGroupMode} onChange={e=>{setComponentGroupMode(e.target.value as 'auto'|'environment'|'zone'|'components');setExpandedComponentGroup('');setFocusedComponent('');setImpactMode(false);setDiagramEditMode(false)}}><option value="auto">Автоматически</option><option value="environment">По контурам</option><option value="zone">По сетевым зонам</option><option value="components">Все компоненты</option></select></label>}{canWrite('board')&&<button type="button" className={diagramEditMode?"primary":""} aria-pressed={diagramEditMode} onClick={()=>{if(diagramEditMode&&boardHasPendingChanges&&!window.confirm('На схеме есть неподтверждённые ВМ, сети или связи. Выйти без записи в реестр? Черновик сохранится в этом браузере и восстановится при возвращении к редактору.'))return;setComponentGroupMode('components');setExpandedComponentGroup('');setFocusedComponent('');setDiagramEditMode(v=>!v)}}>{diagramEditMode?"Завершить редактирование":"Редактировать схему"}</button>}{drill&&<><label className="externalToggle"><input type="checkbox" checked={showExternalDependencies} onChange={e=>{setShowExternalDependencies(e.target.checked);setFocusedComponent('');setImpactMode(false)}}/> Смежные ИС</label><select value={viewMode} onChange={e=>setViewMode(e.target.value as 'architecture'|'security')}><option value="architecture">Архитектура ВМ</option><option value="security">Сети и защита</option></select></>}</>}</div>
  const systemsTabs=<nav className="systemsWorkspaceActions workspaceActionBar" aria-label="Представления систем">
    {(['Реестр ИС','Ресурсная карта','Компоненты','Оборудование','Технологии'] as const).map((name,index)=>{
      if(!canSee((['systems','infrastructure','infrastructure','networks','systems'] as const)[index]))return null
      const active=layer==='infrastructure'?(componentView==='resources'?1:2):equipmentOpen?3:systemsShowTechnologyInventory?4:0
      return <button type="button" key={name} aria-pressed={active===index} onClick={()=>{
        if(active===index)return
        if(index===1){openResourceMap(viewSystem);return}
        if(!leaveWorkspace())return
        setInspectorOpen(false);setDiagramEditMode(false)
        setEquipmentOpen(index===3);setSystemsShowTechnologyInventory(index===4)
        if(index===2){if(componentView==='resources')setComponentView('registry');setLayer('infrastructure');return}
        setLayer('systems')
      }}>{name}</button>
    })}
  </nav>
  function flowAction(action:'attributes'|'data'|'route'|'security',id?:string){
    if(id)setSelectedFlow(id)
    if(action==='attributes'||action==='data'){
      setDataTab(action==='attributes'?'catalog':'map');setFlowDataOpen(true)
    }else{
      setSecurityTab(action==='security');setNetworkPathOpen(true)
    }
  }
  const globalHeaderRef=React.useRef<HTMLElement>(null)
  const workspaceRef=React.useRef<HTMLElement>(null)
  useEffect(()=>{
    const header=globalHeaderRef.current
    if(!header)return
    const update=()=>header.parentElement?.style.setProperty('--hub-header-height',header.offsetHeight+'px')
    update()
    const observer=new ResizeObserver(update)
    observer.observe(header)
    return ()=>observer.disconnect()
  },[])
  const flowTools=<div className="flowToolsActions workspaceActionBar" role="group" aria-label="Действия с данными и маршрутом">
    <button onClick={()=>flowAction('attributes')}>Атрибуты</button>
    <button onClick={()=>flowAction('data')}>Данные</button>
    {tokenReady&&canSee('systems')&&canSee('flows')&&currentFlow&&<button type="button" disabled={flowEditMode||registryBusy} onClick={()=>setCmdbPassportId('flow:'+currentFlow.id)}>Управление КЕ</button>}
    {canSee('networks')&&<><button onClick={()=>flowAction('route')}>Маршрут</button>
    <button onClick={()=>flowAction('security')}>СЗИ</button></>}
  </div>
  const relationScope=
    (!flowEditMode||viewSystem)&&<select aria-label={layer==='flows'?'Система потоков':'Фокус на ИС'} value={viewSystem} disabled={mapNavigationLocked} onChange={event=>{
          setViewSystem(event.target.value);setFlowComponentFocus('');setSelectedFlow('')
          if(!event.target.value||!viewSystem)setDependencyDirection('all')
          setHomeFocusSystemId('');setInspectorOpen(false)
        }}>
          <option value="">{hasAreaScope?'Все участники областей':'Все системы'}</option>
          {objects.map(system=><option key={system.id} value={system.id} disabled={hasAreaScope&&registryRegions!==null&&!allowedFlowSystems.has(system.id)}>{system.name}</option>)}
        </select>
  const relationEditAction=layer==='flows'&&canWrite('flows')&&<button type="button" disabled={mapNavigationLocked} className={flowEditMode?'primary':''} aria-pressed={flowEditMode}
          onClick={()=>openFlowWorkspace(viewSystem,!flowEditMode)}>{flowEditMode?'Вернуться в реестр':'Редактор потоков'}</button>
  const perspectiveAccess:PerspectiveAccess={overview:true,business:canSee('systems')&&canSee('business'),application:canSee('systems')&&canSee('infrastructure'),data:canSee('systems')&&canSee('flows')&&canSee('infrastructure'),network:canSee('systems')&&canSee('networks')&&canSee('infrastructure'),security:canSee('systems'),services:canSee('systems')&&canSee('infrastructure')}
  const perspectiveFacts=useMemo(()=>collectPerspectiveFacts({systems:objects,components:infra,flows,processes,links:businessLinks,networks:segments,interfaces:nics}),[objects,infra,flows,processes,businessLinks,segments,nics])
  const activePerspective=perspectiveAccess[perspective]?perspective:'overview'
  const architectureMap=<ArchitectureHome perspective={activePerspective} perspectiveAccess={perspectiveAccess} perspectiveFacts={perspectiveFacts} perspectiveAvailability={perspectiveAvailability(activePerspective,factCollections)} onPerspectiveChange={view=>{setPerspective(view);if(inspectorOpen&&perspectiveFacts.has(selected))setPanelTab(view==='overview'?'overview':'perspectives')}} scopeControls={relationScope} editAction={relationEditAction} flowSystemId={viewSystem} onFlowSystemChange={setViewSystem} selectedAreaIds={areaIds} setSelectedAreaIds={setAreaIds} onOpenFlow={openFlowCard} onNavigationLockChange={setMapNavigationLocked} mode={layer==='business'?'business':flowMapActive?flowView:homeEntry} logical={{
        relations, positions, saveRelation:canWrite('systems')?async (draft,id)=>{
          const saved=await request<Rel>(id?'/api/relations/'+encodeURIComponent(id):'/api/relations',{
            method:id?'PUT':'POST',body:JSON.stringify(draft)
          })
          setRelations(rows=>id?rows.map(row=>row.id===id?saved:row):[...rows,saved])
        }:undefined, register:logicalRegister, onRegisterChange:setLogicalRegister, direction:dependencyDirection, onDirectionChange:setDependencyDirection, controls: <><select aria-label="Схема" value={diagramId} onChange={e => selectDiagram(e.target.value)}>
          {!diagrams.length && <option value="">Основная карта</option>}
          {diagrams.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        {canWrite('diagrams')&&<ActionButton action="add" label="Создать схему" onClick={addDiagram}/>}
        {dirty&&canWrite('diagrams')&&<ActionButton action="save" label="Сохранить изменения" className="primary" onClick={saveDiagram}/>}</>,
        editing: diagramEditMode, toggleEdit: ()=>setDiagramEditMode(value=>!value), onConnect,
        move: (id,position,startingPositions)=>{setPositions(previous=>({...previous,...startingPositions,[id]:position}));setDirty(true)}
      }} systems={objects} components={infra} flows={flows} processes={processes} categories={categories} links={businessLinks} networks={segments} interfaces={nics} focusSystemId={flowMapActive?viewSystem:homeFocusSystemId} request={tokenReady?request:undefined} onOpenProcess={canSee('business')?id=>{setInspectorOpen(false);setBusinessPassportId(id)}:undefined} canEditLayers={canWrite('diagrams')} canEditFlows={canWrite('flows')} onOpenSystem={id=>{setSelected(id);setInspectorOpen(true);setPanelTab(activePerspective==='overview'||!perspectiveFacts.has(id)?'overview':'perspectives')}} inspectorOpen={inspectorOpen} onCloseSystem={()=>{setInspectorOpen(false);setInspectorExpanded(false);setSelected('');setHomeFocusSystemId('')}} onOpenComponent={id=>{setComponentInspectId(id);setComponentInspectTab('passport')}} onOpenNetworks={()=>openSection('networks')}/>
  return <div className={`shell shellNoCatalog${inspectorOpen&&!inspectorExpanded?" shellInspectorOpen":""}${diagramEditing?" shellDiagramEditing":""}`}>
    <header ref={globalHeaderRef} className="globalHeader workspaceHeader" aria-label="Главная панель Architecture Hub">
      <div className="globalBrand" aria-label="Architecture Hub"><span aria-hidden="true" className="globalBrandMark"/><strong>ArchHub</strong></div>
      <nav className="visibleSections" aria-label="Разделы архитектуры">
        {([['home','Потоки и связи'],['business','Бизнес-процессы'],['systems','Системы'],[canSee('networks')?'networks':'topology','Сети'],
          ['decisions','Техрешения'],['incidents','Инциденты'],['knowledge','База знаний']] as const)
          .filter(([id])=>canSee(id)).map(([id,label])=>{
            const active=id===navSection||(label==='Сети'&&(layer==='networks'||layer==='topology'))
            return <button key={id} type="button" aria-current={active?'page':undefined} className={active?'current':''}
              onClick={()=>openSection(id)}>{label}</button>
          })}
      </nav>
        {!pendingPersonalView&&(canWrite('systems')||canWrite('infrastructure')||canWrite('networks')||canWrite('flows')||canWrite('import'))&&<div className="globalCommands"><details className="layerActions">
          <summary className="actionButton" aria-label="Создать или импортировать"><ActionIcon action="add" label="Создать или импортировать"/></summary>
          <div className="layerActionMenu">
            {canWrite('systems')&&<button onClick={()=>{setPassportEditId('');setComponentInspectId('');setRegistryOpen(null);setCreateObjectOpen(true)}}>Система</button>}
            {canWrite('infrastructure')&&<button onClick={()=>{setInfraSystemId(objects.some(o=>o.id===viewSystem)?viewSystem:'');setInfraParent('');setError('');setEditorOpen(true)}}>Компонент</button>}
            {canWrite('networks')&&<button onClick={()=>editNetwork()}>Сеть</button>}
            {canWrite('flows')&&<button onClick={()=>editFlow()}>Поток</button>}
            {canWrite('import')&&<button onClick={()=>{setPassportEditId('');setComponentInspectId('');setRegistryOpen(null);setKisOpen(true)}}>Импорт КИС</button>}
            <button disabled={!selected||kisExporting} onClick={()=>selected&&exportKis(selected)}>{kisExporting?'Экспорт…':'Экспорт КИС в Excel'}</button>
          </div>
        </details></div>}
      <div className="topActions">
        {openAccess&&(!authProfile||authProfile.auth_kind==='open_access') ? <><span className="accountTopAction openAccessHint">Доступ без пароля</span><button type="button" className="accountTopAction approvalSignInButton" aria-label="Войти для согласования" onClick={()=>{setAuthMode('password');setAuthOpen(true)}}><span className="approvalSignInFull">Войти для согласования</span><span className="approvalSignInShort">Согласование</span></button></>
          : tokenReady ? <button type="button" title="Завершить личный сеанс в этой вкладке" onClick={()=>{
            saveAccessToken('')
            if(openAccess){
              setAuthProfile(null);setNotice('Личная подпись отключена. Доступ без пароля остаётся.')
              void request<AuthProfile>('/api/auth/me').then(setAuthProfile).catch(()=>setAuthProfile(null))
              void refresh()
              return
            }
            setTokenReady(false);setObjects([]);setRelations([]);setDiagrams([]);setInfra([]);setFlows([]);setSegments([]);setNics([]);setCategories([]);setProcesses([]);setBusinessLinks([]);setSelected('');setSelectedFlow('');setError('');setNotice('Демонстрационный режим – только вымышленные данные.');setAuthProfile(null);setUserManagerOpen(false);setChangePasswordOpen(false);void refresh()
          }}>{openAccess?'Выйти из авторизованного режима':'Выйти'}</button>
          : <button type="button" onClick={()=>setAuthOpen(true)}>Войти в рабочее пространство</button>}
        {tokenReady&&authProfile?.role==='admin'&&authProfile.auth_kind!=='open_access'&&<button type="button" className="accountTopAction" onClick={()=>setUserManagerOpen(true)}>Пользователи</button>}
        {tokenReady&&authProfile?.auth_kind==='named_user'&&<button type="button" className="accountTopAction" onClick={()=>setChangePasswordOpen(true)}>Сменить пароль</button>}
        {tokenReady&&authProfile?.username&&<span title={'Роль: '+roleLabel(authProfile.role)} className="accountTopAction">{authProfile.display_name||authProfile.username} · {roleLabel(authProfile.role)}</span>}
      </div>
<div className="globalHeaderActions">{import.meta.env.VITE_WIKI_URL&&<a href={import.meta.env.VITE_WIKI_URL} target="_blank" rel="noopener noreferrer">Wiki.js <span aria-hidden="true">↗</span></a>}</div>
    </header>
    {userManagerOpen&&authProfile?.role==='admin'&&<UserManagement request={request} onClose={()=>setUserManagerOpen(false)}/>}
    {changePasswordOpen&&authProfile?.auth_kind==='named_user'&&<ChangePasswordDialog request={request} onClose={()=>setChangePasswordOpen(false)} onChanged={()=>{saveAccessToken('');setTokenReady(false);setChangePasswordOpen(false);setNotice('Пароль изменён. Войдите повторно с новым паролем.');void refresh()}}/>}
    {authOpen&&<div className="editorBackdrop"><section className="editorDialog" role="dialog" aria-modal="true" aria-label="Вход в Architecture Hub"><div className="dialogHead"><h2>{authMode==='password'?'Вход по паролю':'Служебный вход'}</h2><button type="button" aria-label="Закрыть вход" onClick={()=>{setAuthOpen(false);setAuthDraft('');setAuthUsername('');setAuthError('');setAuthMode('password')}}>Закрыть ×</button></div><p>{authMode==='password'?'Возможности рабочего пространства зависят от вашей роли. Введите логин и пароль. Для прежнего общего пароля оставьте логин пустым.':'Временный вход по техническому ключу для администраторов и интеграций.'}</p><button type="button" className="authAlternateMode" onClick={()=>{setAuthMode(authMode==='password'?'key':'password');setAuthDraft('');setAuthUsername('');setAuthError('')}}>{authMode==='password'?'Служебный вход по ключу':'← Вернуться ко входу по паролю'}</button><form className="detailForm" onSubmit={async e=>{e.preventDefault();setAuthBusy(true);setAuthError('');try{const token=authMode==='password'?await signInWithPassword(authDraft,authUsername):authDraft.trim();saveAccessToken(token);await refresh();setTokenReady(true);setAuthProfile(await request<AuthProfile>('/api/auth/me'));setAuthOpen(false);setAuthDraft('');setAuthUsername('');setAuthMode('password');setError('')}catch(err){saveAccessToken('');setTokenReady(false);setAuthError((err as Error).message)}finally{setAuthBusy(false)}}}>{authMode==='password'&&<label>Логин (для персонального доступа)<input type="text" autoComplete="username" placeholder="Пусто – вход по прежнему общему паролю" value={authUsername} onChange={e=>setAuthUsername(e.target.value)} disabled={authBusy}/></label>}<label>{authMode==='password'?'Пароль':'Технический ключ'}<input type="password" autoComplete={authMode==='password'?'current-password':'off'} required value={authDraft} onChange={e=>setAuthDraft(e.target.value)} disabled={authBusy}/></label>{authError&&<p role="alert" className="authLoginError">{authError}</p>}<button className="primary" disabled={authBusy||!authDraft.trim()}>{authBusy?'Проверка…':'Войти'}</button></form></section></div>}
    <main className="main" ref={workspaceRef} tabIndex={-1}>
      <WorkspaceScrollTop key={[layer,businessView,componentView,flowView,equipmentOpen,systemsShowTechnologyInventory].join(':')}
        workspace={workspaceRef}/>
      {!tokenReady&&<div className="workspaceAccessNotice" role="status">Демонстрационный режим · Вымышленные данные. Изменения не сохраняются.</div>}
      {openAccess&&authProfile?.auth_kind==='open_access'&&<div className="workspaceAccessNotice" role="status">Открытый режим сервера · Изменения записываются в реестр.</div>}
      {!tokenReady&&layer==='home'&&homeEntry==='business'&&<section className="publicDemoJourney" aria-label="Познакомиться с хабом">
        <div><strong>Как портал обновляет профиль сотрудника</strong><p>Один вымышленный пример: система, обмен с каталогом и бизнес-процесс.</p></div>
        <div className="publicDemoJourneyActions">
          <button type="button" onClick={openDemoSystem}>Найти ИС</button>
          <button type="button" onClick={()=>openFlowCard(publicDemoJourney.flowId)}>Проследить поток</button>
          <button type="button" onClick={openDemoProcess}>Посмотреть процесс</button>
        </div>
      </section>}
      {isReadOnly&&<div className="roleReadOnlyNotice" role="status">{roleLabel(authProfile.role)} · только для просмотра</div>}
      {notice && <div className="notice" role="status">{notice}<button onClick={()=>setNotice('')}>×</button></div>}
      {error && <div className="error" role="alert">{error}<button onClick={() => setError('')}>×</button></div>}

      {pendingPersonalView?<section className="sectionScene" aria-label="Восстановление личного вида">
        <p role="status">{error?'Личный вид не удалось загрузить.':'Восстанавливаем сохранённый контекст…'}</p>
        <p className="hint">Проверяем доступ и точные объекты реестра.</p>
        {error&&<button type="button" onClick={()=>location.reload()}>Повторить загрузку</button>}
        <button type="button" onClick={()=>{replaceRestoredPersonalUrl.current=true;setPendingPersonalView('');setPersonalViewError('');setActivePersonalLink(null)}}>Открыть раздел без вида</button>
      </section>:<>
      {navSection==='systems'&&<SectionHeader title="Системы" views={systemsTabs} actions={<>
        <button type="button" onClick={()=>openSection('home')}>Общая карта</button>
        {canWrite('systems')&&<ActionButton action="add" label="Создать ИС" className="primary" onClick={()=>{setPassportEditId('');setCreateObjectOpen(true)}}/>}
      </>}/>}
      {navSection==='home'&&<SectionHeader title="Потоки и связи" className="relationSectionHeader"
        views={<div className="hubViewTabs" role="group" aria-label="Тип связей на архитектурной карте">
          {([['business','Бизнес-связи'],['flows','Потоки данных'],['logical','Логические связи']] as const)
            .filter(([id])=>id!=='flows'||canSee('flows')).map(([id,label])=>
              <button key={id} type="button" disabled={mapNavigationLocked} aria-pressed={relationType===id} onClick={()=>selectRelationType(id)}>{label}</button>)}
        </div>}
        actions={relationType==='business'&&canSee('business')?<button type="button" disabled={mapNavigationLocked} onClick={()=>{
          if(!leaveWorkspace())return
          setBusinessView('registry');setLayer('business')
        }}>{areaIds.length?'Процессы выбранных областей':'Реестр процессов'}</button>:
          layer==='flows'&&canWrite('flows')&&<ActionButton action="add" label="Создать поток" className="primary" onClick={()=>editFlow()}/>}

      />}
      {layer==='flows'&&<nav className="hubViewTabs flowViewNavigation" aria-label="Представления потоков">
          <button disabled={mapNavigationLocked} aria-pressed={flowView==='cards'} onClick={()=>{if(flowView!=='cards')openFlowWorkspace(viewSystem,false)}}>Реестр потоков</button>
          {(['flows','sequence'] as const).map(mode=><button key={mode} disabled={mapNavigationLocked}
            aria-pressed={flowView===mode||(mode==='flows'&&flowView==='diagram')} onClick={()=>{
              if(flowView===mode||!leaveWorkspace())return
              setFlowView(mode)
            }}>{mode==='flows'?'Карта':'Последовательность'}</button>)}
        </nav>}
      {(layer==='networks'||layer==='topology')&&<SectionHeader title="Сети"
        views={<nav className="hubViewTabs" aria-label="Представления сетей">
          {canSee('networks')&&<button aria-pressed={layer==='networks'&&!showNetworkMatrix} onClick={()=>openSection('networks')}>Реестр</button>}
          {canSee('networks')&&canSee('infrastructure')&&<button aria-pressed={layer==='networks'&&showNetworkMatrix} onClick={()=>{if(!leaveWorkspace())return;setLayer('networks');setNetworkMatrix(true)}}>ВМ × сети</button>}
          {canSee('topology')&&<button aria-pressed={layer==='topology'} onClick={()=>openSection('topology')}>Топология</button>}
        </nav>}
        actions={canWrite('networks')&&<ActionButton action="add" label="Создать сеть" className="primary" onClick={()=>editNetwork()}/>}
        controls={layer==='networks'&&<div className="networkRegistryFilters"><input aria-label="Поиск сети" placeholder="Поиск по имени и описанию" value={networkFilter} onChange={e=>setNetworkFilter(e.target.value)}/><select aria-label="Тип сети" value={networkTypeFilter} onChange={e=>setNetworkTypeFilter(e.target.value)}><option value="all">Все типы</option><option value="zone">Зоны</option><option value="vrf">VRF</option><option value="vlan">VLAN</option></select><button disabled={!networkFilter&&networkTypeFilter==='all'} onClick={()=>{setNetworkFilter('');setNetworkTypeFilter('all')}}>Сбросить</button><span>{filteredNetworks.length} записей</span></div>}
      />}
      {layer==='decisions'?<TechnicalDecisions key={authProfile?.id||authProfile?.auth_kind||'demo'} request={request} profile={tokenReady?authProfile:null} systems={objects} items={infra} flows={flows}/>:layer==='knowledge'?<section className="sectionScene" aria-label="База знаний Wiki.js">
        <SectionHeader title="База знаний" controls={<label className="knowledgeSearch">Поиск системы <input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Название ИС"/></label>} actions={wikiPublicUrl&&<a href={wikiPublicUrl} target="_blank" rel="noopener noreferrer" className="knowledgeOpenLink">Открыть Wiki.js ↗</a>}/>
        <div className="knowledgeWorkspace">
        {wikiStatus==='connected'?<div className="knowledgeWorkspaceStatus" role="status"><strong>Интеграция подключена</strong><p>Выберите информационную систему, чтобы искать статьи и привязывать документацию к её паспорту.</p></div>:<div className="knowledgeWorkspaceStatus" role="status"><strong>{wikiStatus==='checking'?'Проверяем подключение…':wikiStatus==='unconfigured'?'Wiki.js ещё не подключена к Architecture Hub':'Подключение Wiki.js не удалось проверить'}</strong><p>Документацию системы можно открыть из списка ниже.</p></div>}
        <div className="knowledgeWorkspaceSystems"><div className="knowledgeWorkspaceList">{objects.filter(o=>!search||o.name.toLowerCase().includes(search.toLowerCase())).map(o=><button key={o.id} type="button" onClick={()=>{setSelected(o.id);setInspectorOpen(true);setPanelTab('knowledge')}}><span>{o.name}</span><small>Открыть документацию</small></button>)}</div>{!objects.length&&<p>После входа здесь появятся информационные системы.</p>}</div>
        </div>
      </section>:layer==='home'||flowMapActive ? architectureMap : layer==='incidents' ? <Incidents readOnly={!canWrite('incidents')} request={request} systems={objects} components={infra} networks={segments} flows={flows}/> : layer==='networks' ? <section className="infraPanel networkRegistry">
 {showNetworkMatrix?<VmNetworkMatrix items={infra} systems={objects} interfaces={nics} segments={filteredNetworks}/>:<div className="registrySplit"><div className="networkTableWrap"><table className="workspaceTable networkTable"><thead><tr><th>Название</th><th>Тип</th><th>Достоверность</th><th>Интерфейсы</th></tr></thead><tbody>
 {filteredNetworks.map(network=><tr key={network.id} className={networkDetailId===network.id?'inspectedRow':''} onClick={()=>setNetworkDetailId(network.id)}>
   <td><button type="button" className="entityName" aria-pressed={networkDetailId===network.id}>{network.name}</button></td>
   <td>{networkTypeLabel(network.kind)}</td><td>{networkVerificationLabel(network.verification)}</td>
   <td>{nics.filter(n=>[n.zone_id,n.vrf_id,n.vlan_id].includes(network.id)).length}</td>
 </tr>)}</tbody></table>{!filteredNetworks.length&&<p role="status">Сети не найдены.</p>}</div>
 {currentNetwork&&filteredNetworks.includes(currentNetwork)&&<RegistrySelection kind="Сеть" title={currentNetwork.name} onClose={()=>setNetworkDetailId('')} actions={canWrite('networks')&&<ActionButton action="edit" label="Редактировать" onClick={()=>editNetwork(currentNetwork)}/>}>
   <dl className="networkFacts"><dt>Тип</dt><dd>{networkTypeLabel(currentNetwork.kind)}</dd>
     <dt>Достоверность</dt><dd>{networkVerificationLabel(currentNetwork.verification)}</dd>
     <dt>Интерфейсы</dt><dd>{networkInterfaces.length}</dd></dl>
   {currentNetwork.description&&<p>{currentNetwork.description}</p>}<h4>Использование</h4>
   {networkInterfaces.map(nic=>{
     const component=infra.find(i=>i.id===nic.item_id)
     return <p key={nic.id}>{component?.name} · {objects.find(o=>o.id===component?.system_id)?.name} · {nic.name} {nic.ip_address}</p>
   })}
   {!networkInterfaces.length&&<p>Привязанных интерфейсов нет.</p>}
   {tokenReady&&canSee('systems')&&canSee('networks')&&['zone','vlan','vrf'].includes(currentNetwork.kind)&&<button type="button" disabled={registryBusy} onClick={()=>setCmdbPassportId('segment:'+currentNetwork.id)}>Управление КЕ</button>}
   {tokenReady&&canSee('knowledge')&&<WikiLinksDisclosure key={'segment:'+currentNetwork.id} entityType="segment" entityId={currentNetwork.id} entityName={currentNetwork.name} configured={wikiConfigured} publicUrl={wikiPublicUrl||import.meta.env.VITE_WIKI_URL||''} canEdit={canWrite('knowledge')} request={request}/>}

 </RegistrySelection>}</div>}
 </section> : layer==='topology' ? <Topology canEditNetworks={canWrite('networks')} canEditFlows={canWrite('flows')} onEditComponent={canWrite('infrastructure')?((id:string)=>{const component=infra.find(i=>i.id===id);if(!component)return;setComponentInspectTab('passport');setComponentInspectId(id);startComponentEdit(component)}):undefined} systems={objects} items={infra} segments={segments} interfaces={nics} flows={flows} saveInterface={async (value,id)=>{
      const uri=id?'/api/network-interfaces/'+id:'/api/network-interfaces'
      await request(uri,{method:id?'PUT':'POST',body:JSON.stringify(value)})
      setNics(await request<Nic[]>('/api/network-interfaces'))
    }} saveSegment={async (value,id)=>{await request(id?'/api/networks/'+id:'/api/networks',{method:id?'PUT':'POST',body:JSON.stringify(value)});setSegments(await request<Segment[]>('/api/networks'))}} saveFlow={async (value,id)=>{ await request(id?'/api/flows/'+id:'/api/flows',{method:id?'PUT':'POST',body:JSON.stringify(value)}); setFlows(await request<Flow[]>('/api/flows')) }}/> : layer==='business' ? <>
      <SectionHeader title="Бизнес-процессы"
        views={<div className="businessRegistryToolbar hubViewTabs" role="group" aria-label="Представление бизнес-архитектуры">
        {([['registry',areaIds.length?'Процессы выбранных областей':'Реестр процессов'],['map','Бизнес-связи'],['matrix','Матрица зависимостей']] as const).map(([view,label])=>
          <button key={view} type="button" disabled={mapNavigationLocked} aria-pressed={businessView===view}
            onClick={()=>{if(businessView!==view&&leaveWorkspace()){setViewSystem('');setBusinessView(view)}}}>{label}</button>)}
        </div>}
        actions={canWrite('business')&&<ActionButton action="add" label="Создать процесс" className="primary" onClick={()=>openBusinessEditor()}/>}
        controls={businessView==='registry'&&workspaceFilters}
      />
      {businessView==='map'?architectureMap:<>
      <BusinessAreaFilter areas={categories.map(category=>({id:'business:'+category.id,name:category.name}))}
        selected={areaIds} onChange={setAreaIds}/>
      <section className="infraPanel businessWorkspace">
      <div className="registrySplit">
        {businessView==='matrix'?<BusinessProcessMatrix
        processes={scopedBusinessProcesses} passports={businessPassports}
        systems={objects.filter(o=>o.kind==='system')} flows={flows}
        links={businessLinks} onOpen={setProcessDetailId}
      />:<div className="registryScroll"><table className="workspaceTable systemsTable"><thead><tr><th>Процесс</th><th>Бизнес-область</th><th>Связанные системы</th></tr></thead><tbody>
        {processRows.map(({process,category,depth})=><tr key={process.id} className={processDetailId===process.id?'inspectedRow':''} onClick={()=>setProcessDetailId(process.id)}>
          <td style={{paddingLeft:12+Math.min(depth,6)*14}}><button type="button" className="entityName" aria-pressed={processDetailId===process.id}>{process.name}</button></td><td>{category.name}</td>
          <td>{businessLinks.filter(l=>l.process_id===process.id).map(l=>objects.find(o=>o.id===l.system_id)?.name).filter(Boolean).join(', ')||'—'}</td>
        </tr>)}</tbody></table>{!processRows.length&&<p role="status">Бизнес-процессы не найдены.</p>}</div>}
        {currentProcess&&((businessView==='matrix'?scopedBusinessProcesses.some(process=>process.id===currentProcess.id):processRows.some(row=>row.process.id===currentProcess.id)))&&<RegistrySelection kind="Бизнес-процесс" title={currentProcess.name} onClose={()=>setProcessDetailId('')} actions={canWrite('business')&&<ActionButton action="edit" label="Редактировать" onClick={()=>openBusinessEditor(currentProcess)}/>}>
          <div className="workspaceActionBar">
          <button onClick={()=>setBusinessPassportId(currentProcess.id)}>Паспорт и шаги</button>
          <button type="button" onClick={()=>{
            if(!leaveWorkspace())return
            setAreaIds(['business:'+currentProcess.category_id]);setViewSystem('');setBusinessView('map')
          }}>На карте бизнес-связей</button></div>
          <p>{currentProcess.description}</p><h4>Связанные системы</h4>
          {businessLinks.filter(l=>l.process_id===currentProcess.id).map(l=><button key={l.id} onClick={()=>{if(!leaveWorkspace())return;setEquipmentOpen(false);setSystemsShowTechnologyInventory(false);setSelected(l.system_id);setInspectorOpen(true);setPanelTab('overview');setLayer('systems')}}>{objects.find(o=>o.id===l.system_id)?.name||'Система'}</button>)}
        </RegistrySelection>}</div>
      </section></>}</> : layer==='systems' ? <section className="systemsWorkspace" data-filters-open={systemFiltersOpen} data-full-table={fullSystemTable} aria-label="Реестр информационных систем">
        {!equipmentOpen&&!systemsShowTechnologyInventory&&<div className="systemRegisterControls">{workspaceFilters}
        <div id="systems-security-filters" className="systemSecurityFilterBar" role="group" aria-label="Фильтры защиты информации">
          <strong>Обработка ПДн: {objects.filter(o=>readSystemSecurity(o.attributes).personal_data==='yes').length} ИС</strong>
          <span>Не выяснено: {objects.filter(o=>readSystemSecurity(o.attributes).personal_data==='unknown').length}</span>
          <label>ПДн <select aria-label="Фильтр обработки ПДн" value={systemPdFilter} onChange={event=>setSystemPdFilter(event.target.value as typeof systemPdFilter)}>
            <option value="all">Все системы</option><option value="yes">Обрабатываются</option><option value="no">Не обрабатываются</option><option value="unknown">Не выяснено</option>
          </select></label>
          <label>Уровень ПДн <select aria-label="Фильтр уровня защищённости ПДн" value={systemProtectionFilter} onChange={event=>setSystemProtectionFilter(event.target.value)}>
            <option value="all">Все уровни</option><option value="">Не определён</option><option value="UZ1">УЗ-1</option><option value="UZ2">УЗ-2</option><option value="UZ3">УЗ-3</option><option value="UZ4">УЗ-4</option>
          </select></label>

          <label className="mobileFullSystemTable"><input type="checkbox" checked={fullSystemTable} onChange={event=>setFullSystemTable(event.target.checked)}/> Все столбцы реестра</label>
        </div></div>}
        {qualityOpen&&!equipmentOpen&&!systemsShowTechnologyInventory&&tokenReady&&canSee('systems')&&<CmdbQuality request={request} refreshKey={qualityRefresh} canManageSchema={canWrite('systems')&&authProfile?.auth_kind!=='open_access'&&(authProfile?.role==='admin'||authProfile?.auth_kind==='development')}
          canOpen={key=>{const [kind,id]=key.split(':');return kind==='system'?objects.some(o=>o.id===id):kind==='component'&&canSee('infrastructure')?infra.some(o=>o.id===id):kind==='process'?canSee('business')&&processes.some(o=>o.id===id):kind==='flow'?canSee('flows')&&flows.some(o=>o.id===id):kind==='segment'&&canSee('networks')&&segments.some(o=>o.id===id&&['zone','vlan','vrf'].includes(o.kind))}}
          onOpen={key=>{const [kind,id]=key.split(':');if(!leaveWorkspace())return;setQualityOpen(true);if(kind==='component'){setComponentInspectId(id);setComponentInspectTab('governance')}else if(kind==='system'||kind==='process'||kind==='flow'&&canSee('flows')||kind==='segment'&&canSee('networks')){setCmdbPassportId(key)}}}/>}
        {equipmentOpen&&canSee('networks') ? <NetworkPathCatalog inventory initialAssetId={inventoryAssetId} systems={objects} canEditAssets={canWrite('networks')} request={request} flows={flows} components={infra} interfaces={nics} segments={segments} initialFlowId={selectedFlow} onClose={()=>setEquipmentOpen(false)}/> : systemsShowTechnologyInventory ? <TechnologyInventory request={request} onOpenSystem={id=>{setSystemsShowTechnologyInventory(false);setSelected(id);setInspectorOpen(true);setPanelTab('technologies')}}/> : <div className="systemsTableWrap">
                <table className="workspaceTable systemsTable"><thead><tr><th>Система</th><th>Тип</th><th>Статус</th><th>ПДн</th><th>УЗ ПДн</th><th>Класс ГИС</th><th>Внутренний класс ИБ</th><th>Компоненты</th><th>Действия</th></tr></thead><tbody>
          {registrySystems.map(o=><tr key={o.id} className={inspectorOpen && selected === o.id ? 'inspectedRow' : undefined}><td><button type="button" className="systemNameLink entityName" onClick={()=>{setSelected(o.id);setInspectorOpen(true);setPanelTab('overview')}}><span className="systemNameWithLogo"><SystemLogo size="small" logo={logoFromAttributes(o.attributes)}/>{o.name}</span></button>{o.description&&<small className="systemDescription">{o.description}</small>}</td><td>{o.kind==='system'?'ИС':o.kind||'ИС'}</td><td><span className="tag">{({active:'Действует',draft:'Черновик',planned:'Планируется',retired:'Выведена'} as Record<string,string>)[o.status]||o.status||'Не указан'}</span></td><td><SystemSecurityMarker profile={readSystemSecurity(o.attributes)}/></td><td>{readSystemSecurity(o.attributes).personal_data==='yes'?pdnLevelLabel(readSystemSecurity(o.attributes).pdn_level):'—'}</td><td>{gisClassLabel(readSystemSecurity(o.attributes).gis_class)}</td><td>{readSystemSecurity(o.attributes).internal_class||'—'}</td><td>{infra.filter(i=>i.system_id===o.id).length}</td><td><div className="systemRowActions"><button type="button" onClick={()=>{setSelected(o.id);setInspectorOpen(true);setPanelTab('overview')}}>Паспорт</button><button type="button" onClick={()=>{if(!leaveWorkspace())return;setViewSystem(o.id);setComponentView('diagram');setLayer('infrastructure');setInspectorOpen(false)}}>Компоненты</button>{canSee('infrastructure')&&<button onClick={()=>openResourceMap(o.id)}>Ресурсная карта</button>}{canSee('home')&&<button type="button" onClick={()=>openSystemDependencies(o.id)}>Схема зависимостей</button>}</div></td></tr>)}
          {!registrySystems.length&&<tr><td colSpan={9} role="status">{workspaceQuery?'Системы не найдены.':objects.length?'Нет систем по выбранным фильтрам. Очистите отбор ИБ.':'Информационные системы пока не добавлены.'}</td></tr>}
        </tbody></table></div>}
      </section> : <section className="infraPanel">
        {drill && layer!=='infrastructure' && <button onClick={()=>openSection('systems')}>← К общей карте</button>}
        {layer==='infrastructure' ? <>
          {(componentView!=='resources'||!drill)&&componentScopeControls}
          {!diagramEditing&&componentView!=='resources'&&componentView!=='composition'&&workspaceFilters}
          {componentView==='resources'&&(drill?<SystemResourceMap key={drill.id} scopeControls={componentScopeControls} system={drill} items={localComponents} request={request}
            readAssets={canSee('networks')} canEditAssets={canWrite('networks')} canEditComponents={canWrite('infrastructure')}
            onCreate={()=>{
              setResourceCreateSystem(drill.id);setInfraSystemId(drill.id);setInfraKind('vm');setInfraParent('');setInfraName('');setInfraDetails('');setError('');setEditorOpen(true)
            }}
            onOpenAsset={id=>{
              if(!leaveWorkspace())return
              setInventoryAssetId(id);setEquipmentOpen(true);setSystemsShowTechnologyInventory(false);setLayer('systems')
            }}
            onSaved={moves=>setInfra(all=>all.map(item=>moves.has(item.id)?{...item,parent_id:moves.get(item.id)??null}:item))}
            onOpen={id=>{setComponentInspectId(id);setComponentInspectTab('passport')}}/>:<p>{resourceSystems.length?'Выберите ИС для просмотра ресурсной карты.':'Нет доступных информационных систем.'}</p>)}
          {componentView==='composition'&&(drill?<SystemComposition flows={flows} items={localComponents} onOpen={id=>{setComponentInspectId(id);setComponentInspectTab('passport')}}/>:<p>Выберите ИС для просмотра размещения компонентов.</p>)}
          {componentView==='diagram'&&!drill&&!diagramEditMode&&<div className="componentScopePrompt">Выберите ИС для просмотра её компонентов.</div>}
          {componentView==='diagram'&&!drill&&diagramEditMode&&<section className="diagramEditorEntry" role="region" aria-label="Выбор информационной системы для редактора">
            <h3>Выберите информационную систему</h3>
            <label>Информационная система <select aria-label="Выбрать ИС для редактора компонентов" value={viewSystem} onChange={e=>setViewSystem(e.target.value)}><option value="">Выберите ИС</option>{objects.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          </section>}
          {componentView==='diagram'&&drill&&<>
          {!diagramEditMode&&<div className="diagramLegend" aria-label="Условные обозначения схемы">
            <span><i className="legendSwatch legendLocal"></i>Компоненты текущей ИС: {scopedItems.filter(i=>localIds.has(i.id)).length}</span>
            {showExternalDependencies&&<span><i className="legendSwatch legendExternal"></i>Смежные ИС: {scopedItems.filter(i=>externalIds.has(i.id)).length}</span>}
            <span>Направленные потоки: {visibleDrillFlows.length}</span>
          </div>}
          {drill && focusActive && <div className="graphFocusToolbar"><span>{scopedItems.find(i=>i.id===focusedComponent)?.name} · связей: {scopedFlows.filter(f=>f.source_id===focusedComponent||f.target_id===focusedComponent).length}</span><button onClick={()=>{setComponentInspectId(focusedComponent);setComponentInspectTab('passport')}}>Паспорт компонента</button><button onClick={()=>setImpactMode(v=>!v)}>{impactMode?'Прямые связи':'Влияние отказа →'}</button>{impactMode&&<span role="status">Потенциально затронуто: {impacted.size} компонентов (по направлению зарегистрированных потоков)</span>}<button onClick={()=>{setFocusedComponent('');setImpactMode(false)}}>Сбросить выделение</button></div>}
          {impactMode&&focusActive&&<div className="impactRoutes" aria-label="Маршруты потенциального влияния">
            <strong>Цепочки потенциального влияния</strong>
            <p className="hint">Маршруты построены по направлению зарегистрированных потоков; даже подтверждённый поток не доказывает фактический отказ получателя.</p>
            {impactPaths.length===0?<p>Исходящие зависимости внутри выбранной схемы не зарегистрированы.</p>:impactPaths.map(route=><div className="impactRoute" key={route.target}><span>{route.nodes.map(id=>scopedItems.find(i=>i.id===id)?.name||id).join(' → ')}</span><small>{route.steps} переходов · {route.verification}</small><button type="button" onClick={()=>setFocusedComponent(route.target)}>Выделить компонент</button></div>)}
          </div>}
          {drill && effectiveComponentGroupMode&&<div className="componentGroupBar" role="status">{isComponentGroupOverview?`Группы: ${displayedComponentCount} · компонентов: ${scopedItems.length} · потоки между группами: ${groupedComponents?.edges.reduce((n,e)=>n+e.count,0)||0}`:`Группа: ${groupedComponents?.nodes.find(group=>group.id===expandedComponentGroup)?.label||'Неизвестная'} · компонентов: ${displayedComponentCount}`}{expandedComponentGroup&&<button type="button" onClick={()=>{setExpandedComponentGroup('');setFocusedComponent('');setImpactMode(false)}}>← Ко всем группам</button>}</div>}
          {drill&&diagramEditMode&&!effectiveComponentGroupMode&&<ArchitectureBoard demoMode={!tokenReady} key={viewSystem} onDraftStateChange={setBoardHasPendingChanges} systemId={viewSystem} ownerName={objects.find(o=>o.id===viewSystem)?.name||''} ownerBySystemId={Object.fromEntries(objects.map(o=>[o.id,o.name]))} items={infra.filter(i=>i.system_id===viewSystem)} networks={segments} interfaces={nics} flows={flows} savedPositions={componentCanvasPositions[viewSystem]||{}} onPositionChange={node=>moveComponentOnCanvas(viewSystem,node)} request={request} onEditNetwork={id=>{const segment=segments.find(n=>n.id===id);if(segment)editNetwork(segment)}} onCommitted={async()=>{setInfra(await request<Infra[]>('/api/infra'));setFlows(await request<Flow[]>('/api/flows'));setSegments(await request<Segment[]>('/api/networks'));setNics(await request<Nic[]>('/api/network-interfaces'))}}/>}
          {bundleValid&&bundleMembers&&<ComponentFlowBundle key={drillBundle!.pair} flows={bundleMembers}
            source={infra.find(i=>i.id===bundleMembers[0].source_id)?.name||bundleMembers[0].source_id}
            target={infra.find(i=>i.id===bundleMembers[0].target_id)?.name||bundleMembers[0].target_id}
            canOpen={canSee('flows')} onOpen={openFlowCard} onClose={()=>closeDrillBundle(true)}/>}
          {drill && (!diagramEditMode||!!effectiveComponentGroupMode) && <div className="miniArchitecture" data-active-graph="infrastructure"><ReactFlow minZoom={0.08} maxZoom={renderedDrillNodes.length<=2?0.85:1.2} fitViewOptions={{padding:0.22,maxZoom:renderedDrillNodes.length<=2?0.85:1.2}} key={drill.id+viewMode+(effectiveComponentGroupMode||'components')+expandedComponentGroup} nodes={componentMeasurements.apply(renderedDrillNodes)} edges={renderedDrillEdges} nodeTypes={{readonlyFlowNode:ReadonlyFlowNode}} edgeTypes={{reciprocal:ReciprocalEdge,'obstacle-aware':ObstacleAwareEdge}} onNodeClick={(_,node)=>{closeDrillBundle();if(isComponentGroupOverview){setExpandedComponentGroup(node.id);setFocusedComponent('');setImpactMode(false)}else if(diagramEditMode&&componentCanvasTool==='connect'&&!effectiveComponentGroupMode){if(connectionStart&&connectionStart!==node.id){connectComponents({source:connectionStart,target:node.id,sourceHandle:null,targetHandle:null});setConnectionStart('')}else setConnectionStart(node.id)}else {setFocusedComponent(node.id);setComponentInspectId(node.id);setComponentInspectTab('passport')}}} onPaneClick={()=>{closeDrillBundle();setFocusedComponent('');setConnectionStart('')}} onConnect={diagramEditMode&&!effectiveComponentGroupMode?connectComponents:undefined} onEdgeClick={(_,edge)=>{if(edge.id.startsWith('flow-pair:'))selectDrillEdge(edge.id.slice('flow-pair:'.length))}} fitView nodesConnectable={diagramEditMode&&!effectiveComponentGroupMode} nodesDraggable={diagramEditMode&&!effectiveComponentGroupMode&&componentCanvasTool==='move'} onNodesChange={changes=>{componentMeasurements.record(changes);if(!effectiveComponentGroupMode)updateComponentDrag(changes)}} onNodeDragStop={(_,node)=>{if(diagramEditMode&&!effectiveComponentGroupMode)moveComponentOnCanvas(viewSystem,node)}}><AutoFit maxFitZoom={renderedDrillNodes.length<=2?0.85:1.2} trackNodeBounds={viewNetworkNodes.length>0&&!effectiveComponentGroupMode} layoutKey={viewMode+(effectiveComponentGroupMode||'components')+expandedComponentGroup+JSON.stringify(boardViewLayout)+JSON.stringify(boardViewFlowAnchors)+visibleDrillFlows.map(f=>f.source_id+f.target_id).join('|')}/><Background gap={20}/><Controls showInteractive={false}/></ReactFlow></div>}
          {viewMode==='security'&&!diagramEditMode&&<div className="networkZones">{zones.map(z=><article key={z} className="zoneCard"><h3>{segments.find(s=>s.id===z)?.name||z}</h3>{scopedItems.filter(i=>(nics.find(n=>n.item_id===i.id)?.zone_id||String(i.details.security_zone||'Зона неизвестна'))===z).map(i=><button key={i.id} onClick={()=>setSelected(i.system_id)}><strong>{i.name}</strong><small>{nics.filter(n=>n.item_id===i.id).map(n=>n.name+' · '+segmentName(n.vrf_id)+' · '+segmentName(n.vlan_id)).join('; ')||'Сетевой интерфейс не задан'}</small></button>)}</article>)}</div>}
          {viewMode==='security'&&!diagramEditMode&&<div className="networkLegend">Цвет стрелки: зелёный – указан тип защиты; оранжевый – неизвестно. Наличие TLS не подтверждает защиту всего маршрута. Неподтверждённые параметры требуют проверки.</div>}
          </>}

          {componentView==='registry'&&<section className="architectureRegistry" aria-label="Архитектурный реестр"><div className="architectureRegistryHeader"><div><h3>Архитектурный реестр</h3><small>Компонентов: {registryItems.length}</small></div><div className="registryHeaderActions workspaceActionBar">{canWrite('infrastructure')&&<ActionButton action="add" label="+ Компонент" className="primary" onClick={()=>{setInfraSystemId(viewSystem);setInfraParent('');setError('');setEditorOpen(true)}}/>}<details className="registryColumnPicker"><summary>Столбцы</summary><div role="group" aria-label="Видимые столбцы реестра"><p>Компонент, тип, ИС и паспорт показываются всегда.</p>{optionalRegistryColumns.map(([id,label])=><label key={id}><input type="checkbox" checked={registryColumnVisible(id)} onChange={e=>setRegistryColumns(current=>e.target.checked?[...current,id]:current.filter(value=>value!==id))}/>{label}</label>)}<button type="button" onClick={()=>setRegistryColumns(['parent','environment','zone','interfaces','flows'])}>По умолчанию</button></div></details><ActionButton action="download" label={'Экспорт CSV ('+registryItems.length+')'} onClick={exportRegistryCsv} disabled={!registryItems.length}/></div></div><div className="architectureRegistryControls"><label>Сортировать <select value={registrySort} onChange={e=>setRegistrySort(e.target.value as 'name'|'kind'|'system')}><option value="name">По названию</option><option value="kind">По типу</option><option value="system">По системе</option></select></label>{registrySelected.length>0&&<><label>Массовое изменение <select aria-label="Массовое изменение" value={registryBulkField} onChange={e=>setRegistryBulkField(e.target.value)}><option value="owner">Владелец</option><option value="responsible">Ответственный</option><option value="sla">SLA</option><option value="environment">Контур</option><option value="security_zone">Зона безопасности</option></select></label><label>Значение <input value={registryBulkValue} onChange={e=>setRegistryBulkValue(e.target.value)} placeholder="Новое значение"/></label><button type="button" disabled={registryBulkBusy||!registrySelected.length} onClick={()=>void applyRegistryBulk()}>{registryBulkBusy?'Сохранение…':'Изменить выбранные ('+registrySelected.length+')'}</button></>}</div><div className="architectureRegistryTableWrap"><table className="workspaceTable"><thead><tr><th><input type="checkbox" aria-label="Выбрать все отображаемые" checked={registryItems.length>0&&registryItems.every(i=>registrySelected.includes(i.id))} onChange={e=>setRegistrySelected(e.target.checked?registryItems.map(i=>i.id):[])}/></th><th>Компонент</th><th>Тип</th><th>ИС</th>{registryColumnVisible('parent')&&<th>Родитель</th>}{registryColumnVisible('environment')&&<th>Контур</th>}{registryColumnVisible('owner')&&<th>Владелец</th>}{registryColumnVisible('responsible')&&<th>Ответственный</th>}{registryColumnVisible('sla')&&<th>SLA</th>}{registryColumnVisible('zone')&&<th>Зона</th>}{registryColumnVisible('interfaces')&&<th>Интерфейсы</th>}{registryColumnVisible('flows')&&<th>Потоки</th>}<th>Паспорт</th></tr></thead><tbody>{registryItems.map(i=><tr key={i.id}><td><input type="checkbox" aria-label={'Выбрать '+i.name} checked={registrySelected.includes(i.id)} onChange={e=>setRegistrySelected(prev=>e.target.checked?[...prev.filter(id=>id!==i.id),i.id]:prev.filter(id=>id!==i.id))}/></td><td><button className="entityName" onClick={()=>{setComponentInspectId(i.id);setComponentInspectTab('passport')}}>{i.name}</button></td><td>{i.kind}</td><td>{objects.find(o=>o.id===i.system_id)?.name||'—'}</td>{registryColumnVisible('parent')&&<td>{infra.find(x=>x.id===i.parent_id)?.name||'—'}</td>}{registryColumnVisible('environment')&&<td>{String(i.details.environment||'—')}</td>}{registryColumnVisible('owner')&&<td>{String(i.details.owner||'—')}</td>}{registryColumnVisible('responsible')&&<td>{String(i.details.responsible||'—')}</td>}{registryColumnVisible('sla')&&<td>{String(i.details.sla||'—')}</td>}{registryColumnVisible('zone')&&<td>{String(i.details.security_zone||'—')}</td>}{registryColumnVisible('interfaces')&&<td>{nics.filter(n=>n.item_id===i.id).length}</td>}{registryColumnVisible('flows')&&<td>{flows.filter(f=>f.source_id===i.id||f.target_id===i.id).length}</td>}<td><button type="button" onClick={()=>{setComponentInspectId(i.id);setComponentInspectTab('passport')}}>Открыть</button></td></tr>)}</tbody></table></div>{!registryItems.length&&componentEmptyState}</section>}

          {!diagramEditMode&&componentView!=='resources'&&componentQualityDetails}
          {componentView==='cards'&&<div className="infraGrid">{infra.filter(filterInfra).map(i=><article className="infraCard" key={i.id}>
            <span className="tag">{i.kind}</span><h3>{i.name}</h3><button type="button" onClick={()=>{setComponentInspectId(i.id);setComponentInspectTab("passport")}}>Карточка компонента</button>
            <p>{objects.find(o=>o.id===i.system_id)?.name}</p>
            {i.parent_id&&<small>Входит в: {infra.find(x=>x.id===i.parent_id)?.name||'Неизвестно'}</small>}
            <p>{i.description}</p><p><strong>{String(i.details.environment||"")}</strong> · {String(i.details.security_zone||"Зона неизвестна")} · {String(i.details.vrf||"VRF неизвестен")}</p>
          </article>)}{!registryItems.length&&componentEmptyState}</div>}
        </> : <>
          <div className="relationToolbar registryRelationToolbar" role="group" aria-label="Инструменты потоков и связей">
          {relationScope}
          {!flowEditMode&&workspaceFilters}
          {relationEditAction}
          <div className="relationCount">{flowView==='diagram'&&<label className="flowDetailControl">Детализация <select aria-label="Детализация схемы потоков" value={flowDetailPreference} onChange={e=>{setFlowDetailPreference(e.target.value as 'auto'|'systems'|'components');setSelectedFlow('');setExpandedFlowPair('')}}><option value="auto">Автоматически</option><option value="systems">По системам</option><option value="components">Все компоненты</option></select></label>}<span>{visibleFlows.length} потоков</span>
          {flowView==='diagram'&&selectedFlow&&flowTools}
          {scopedFlowRegistry&&<button type="button" onClick={()=>{setAreaIds([]);setViewSystem('')}}>Сбросить бизнес-области</button>}</div>
          {!flowEditMode&&<Disclosure label="Настройки потоков и качество данных">

          <div style={{display:'flex',gap:8,alignItems:'center',marginBottom:8}}><label><input type="checkbox" checked={flowFocusOnly} onChange={e=>setFlowFocusOnly(e.target.checked)}/> Только выбранный поток</label>{selectedFlow&&<button type="button" onClick={()=>setSelectedFlow('')}>Снять выделение</button>}</div>
          <div className="flowComponentSearch"><label>Поиск компонента <input type="search" aria-label="Поиск компонента на схеме" value={flowComponentQuery} onChange={e=>setFlowComponentQuery(e.target.value)} placeholder="Название системы или компонента"/></label><label>Показать связи компонента <select aria-label="Показать связи компонента" value={flowComponentFocus} onChange={e=>{setFlowComponentFocus(e.target.value);setFlowDepth(1);setSelectedFlow('');setExpandedFlowPair('')}}><option value="">Все компоненты</option>{infra.filter(i=>flows.filter(filterFlow).some(f=>f.source_id===i.id||f.target_id===i.id)).filter(i=>!flowComponentQuery||[i.name,i.kind,objects.find(o=>o.id===i.system_id)?.name||''].join(' ').toLowerCase().includes(flowComponentQuery.toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>{flowComponentFocus&&<button type="button" onClick={()=>{setFlowComponentFocus('');setSelectedFlow('');setExpandedFlowPair('')}}>Сбросить фокус</button>}</div>
          <button type="button" onClick={exportVisibleFlowsCsv} disabled={!visibleFlows.length} title="Экспортировать отображаемые потоки в CSV для Excel">Экспорт потоков CSV ({visibleFlows.length})</button>
          <label className="flowGroupingToggle"><input type="checkbox" checked={groupFlowEdges} onChange={e=>setGroupFlowEdges(e.target.checked)}/> Группировать параллельные потоки на схеме <small>(все направления доступны в карточках ниже)</small></label>
                    <section className="flowAudit" aria-label="Контроль достоверности потоков"><div className="flowAuditSummary"><strong>Качество данных потоков</strong><span>Всего: {visibleFlows.length} · Требуют подтверждения: {unverifiedFlows.length} · Неполные характеристики: {incompleteFlows.length}</span></div><details><summary>Потоки, требующие проверки ({unverifiedFlows.length})</summary><p className="hint">Подтверждёнными считаются только записи с явно указанным статусом подтверждения. Статус не заменяет фактическую проверку.</p>{unverifiedFlows.map(f=><div className="qualityAuditRow" key={f.id}><button type="button" onClick={()=>{setExpandedFlowPair('');editFlow(f)}}>{f.name}</button><small>{f.verification||'Статус не указан'}</small></div>)}</details><details><summary>Неполные технические характеристики ({incompleteFlows.length})</summary>{incompleteFlows.map(f=><div className="qualityAuditRow" key={f.id}><button type="button" onClick={()=>{setExpandedFlowPair('');editFlow(f)}}>{f.name}</button><small>{[!f.data_description?.trim()?'данные':null,!f.protocol?.trim()?'протокол':null,!f.port?.trim()?'порт':null,!f.security?.trim()?'защита':null].filter(Boolean).join(', ')}</small></div>)}</details></section>
<div className="flowLayoutControls" aria-label="Настройки расположения схемы"><label>Расположение <select value={flowLayoutOrientation} onChange={e=>setFlowLayoutOrientation(e.target.value as 'horizontal'|'vertical')}><option value="horizontal">Слева направо</option><option value="vertical">Сверху вниз</option></select></label><label>Расстояния <select value={flowLayoutDensity} onChange={e=>setFlowLayoutDensity(e.target.value as 'compact'|'normal'|'spacious')}><option value="compact">Компактно</option><option value="normal">Стандартно</option><option value="spacious">Просторно</option></select></label></div>
          </Disclosure>}
          </div>
          {flowComponentFocus&&flowView==='diagram'&&!flowEditMode&&<div className="flowContextToolbar" role="status">
            <strong>Связи: {infra.find(i=>i.id===flowComponentFocus)?.name||'Компонент не найден'}</strong>
            <label>Направление <select aria-label="Направление потоков" value={flowDirection} onChange={e=>setFlowDirection(e.target.value as 'both'|'incoming'|'outgoing')}><option value="both">Все</option><option value="incoming">Входящие</option><option value="outgoing">Исходящие</option></select></label>
            <label>Глубина <select aria-label="Глубина связей" value={flowDepth} onChange={e=>setFlowDepth(Number(e.target.value))}><option value={1}>1 уровень</option><option value={2}>2 уровня</option><option value={3}>3 уровня</option></select></label>
            <button type="button" onClick={()=>{setFlowComponentFocus('');setHighlightedFlowComponent('');setSelectedFlow('');setExpandedFlowPair('')}}>Показать все потоки</button>
          </div>}
          {flowView==='diagram'&&!flowEditMode&&activeSelectedFlow&&<div className="flowContextToolbar" role="status" aria-label="Выбранный технический поток">
            <strong>Выбран поток: {activeSelectedFlow.name}</strong>
            <span>{infra.find(i=>i.id===activeSelectedFlow.source_id)?.name||'Источник не найден'} → {infra.find(i=>i.id===activeSelectedFlow.target_id)?.name||'Получатель не найден'}</span>
            <button type="button" onClick={()=>{setSelectedFlow('');setFlowFocusOnly(false);setExpandedFlowPair('')}}>Показать все потоки</button>
          </div>}
          {flowView==='diagram'&&!flowEditMode&&selectedFlow&&flowCollectionLoaded&&!activeSelectedFlow&&<div role="status" aria-label="Технический поток недоступен" className="flowContextToolbar">
            {selectedFlowHiddenByScope?'Выбранный поток скрыт фильтрами.':'Поток по ссылке недоступен. Возможно, он удалён или не входит в ваши права доступа.'}
            {selectedFlowHiddenByScope?<button type="button" onClick={()=>{setSelectedFlow('');setFlowFocusOnly(false);setWorkspaceQuery('');setWorkspaceVerified('all');setViewSystem('')}}>Сбросить фильтры</button>:
              <button type="button" onClick={()=>{setSelectedFlow('');setFlowFocusOnly(false);setExpandedFlowPair('')}}>Показать все потоки</button>}
          </div>}
          {flowView==='diagram'&&!flowEditMode&&<div className="miniArchitecture" data-active-graph="flows" role="region" aria-label="Схема потоков">
            {effectiveFlowOverview?
              <ReactFlow
                nodes={flowSystemIds.map((id,index)=>({
                  id,
                  position:flowOverviewPositions[id]||{x:(index%3)*310,y:Math.floor(index/3)*170},
                  data:{label:<DiagramNodeLabel name={objects.find(o=>o.id===id)?.name||'ИС'} kind={objects.find(o=>o.id===id)?.kind||'system'} logo={logoFromAttributes(objects.find(o=>o.id===id)?.attributes)} subtitle={infra.filter(i=>i.system_id===id).length+' компонентов · '+visibleFlows.filter(f=>infra.some(i=>i.id===f.source_id&&i.system_id===id)||infra.some(i=>i.id===f.target_id&&i.system_id===id)).length+' потоков'}/>},
                  style:diagramCardStyle()
                }))}
                edges={overviewPairs.map(pair=>{
                  const [source,target]=pair.split('|')
                  const count=flowSystemEdges.filter(x=>x.source===source&&x.target===target).length
                  return {id:pair,source,target,type:'smoothstep',label:flowCountLabel(count),style:{stroke:'#64748b',strokeWidth:1.5},markerEnd:{type:MarkerType.ArrowClosed,width:12,height:12,color:'#64748b'}}
                })}
                minZoom={0.08} maxZoom={1} fitView
                fitViewOptions={{padding:0.2,maxZoom:1}}
                nodesDraggable={false} nodesConnectable={false}
                onNodeClick={(_,node)=>{
                  setViewSystem(node.id);setFlowDetailPreference('components');setFlowSystemOverview(false)
                  setFlowComponentFocus('');setHighlightedFlowComponent('');setSelectedFlow('')
                }}
                onEdgeClick={(_,edge)=>{
                  const item=flowSystemEdges.find(x=>x.source+'|'+x.target===edge.id)
                  if(item){
                    setFlowDetailPreference('components');setFlowSystemOverview(false)
                    setViewSystem('');setSelectedFlow(item.flow.id)
                    setHighlightedFlowComponent('')
                    setExpandedFlowPair(item.flow.source_id+'|'+item.flow.target_id)
                  }
                }}>
                <AutoFit maxFitZoom={1} layoutKey={'systems:'+flowSystemIds.join('|')+':'+flowLayoutOrientation}/>
                <Background gap={20}/><Controls showInteractive={false}/>
              </ReactFlow>:
              <ReactFlow
                edgeTypes={{reciprocal:ReciprocalEdge,'obstacle-aware':ObstacleAwareEdge}}
                nodes={infra.filter(i=>renderedFlowComponentIds.has(i.id)).map((i,idx)=>{
                  const selectedNode=nodeFocusId===i.id
                  const flowEndpoint=Boolean(activeSelectedFlow&&(activeSelectedFlow.source_id===i.id||activeSelectedFlow.target_id===i.id))
                  const emphasize=Boolean(selectedNode||flowEndpoint)
                  const subdued=Boolean((activeSelectedFlow||nodeFocusId)&&!highlightedFlowNodes.has(i.id))
                  return {
                    id:i.id,
                    // Keep the flow node measurable while data and filters update on a deep link.
                    // React Flow may otherwise leave cards hidden and omit their edge handles.
                    measured:{width:245,height:112},
                    sourcePosition:flowLayoutOrientation==='horizontal'?Position.Right:Position.Bottom,
                    targetPosition:flowLayoutOrientation==='horizontal'?Position.Left:Position.Top,
                    position:flowPositions[i.id]||{x:(idx%3)*310,y:Math.floor(idx/3)*170},
                    data:{label:<DiagramNodeLabel name={i.name} kind={i.kind} subtitle={objects.find(o=>o.id===i.system_id)?.name||'ИС не указана'} detail={i.kind+' · '+String(i.details.security_zone||'зона не задана')}/>},
                    style:diagramCardStyle({
                      border:emphasize?'2px solid #2563eb':'1px solid #94a3b8',
                      background:emphasize?'#eff6ff':'#fff',
                      opacity:subdued?0.36:1
                    })
                  }
                })}
                edges={renderedFlows.filter((flow,index,all)=>!groupFlowEdges||!all.slice(0,index).some(previous=>previous.source_id===flow.source_id&&previous.target_id===flow.target_id)).map(flow=>{
                  const samePair=renderedFlows.filter(item=>item.source_id===flow.source_id&&item.target_id===flow.target_id)
                  const selectedPair=Boolean(activeSelectedFlow&&activeSelectedFlow.source_id===flow.source_id&&activeSelectedFlow.target_id===flow.target_id)
                  const highlighted=selectedPair||(!activeSelectedFlow&&Boolean(nodeFocusId&&(flow.source_id===nodeFocusId||flow.target_id===nodeFocusId)))
                  const dimmed=Boolean((activeSelectedFlow||nodeFocusId)&&!highlighted)
                  return {
                    id:flow.id,source:flow.source_id,target:flow.target_id,
                    type:renderedFlows.some(item=>item.source_id===flow.target_id&&item.target_id===flow.source_id)?'reciprocal':'smoothstep',
                    data:{caption:groupFlowEdges?flowCountLabel(samePair.length):flow.name},
                    pathOptions:{borderRadius:12,offset:24},
                    label:activeSelectedFlow?.id===flow.id||!groupFlowEdges?flow.name:groupFlowEdges&&samePair.length>1?flowCountLabel(samePair.length):'',
                    labelStyle:{fontSize:11,fill:'#475569'},
                    labelBgStyle:{fill:'#fff',fillOpacity:0.92},
                    style:{stroke:highlighted?'#2563eb':'#94a3b8',strokeWidth:highlighted?2.5:1.3,opacity:dimmed?0.2:1},
                    markerEnd:{type:MarkerType.ArrowClosed,width:12,height:12,color:highlighted?'#2563eb':'#94a3b8'},
                    zIndex:highlighted?100:0
                  }
                })}
                fitView minZoom={0.08} maxZoom={1.1}
                nodesDraggable={false} nodesConnectable={false} elementsSelectable={true}
                onEdgeClick={(_,edge)=>{
                  const flow=renderedFlows.find(item=>item.id===edge.id)
                  if(flow){
                    setSelectedFlow(flow.id);setHighlightedFlowComponent('')
                    setExpandedFlowPair(flow.source_id+'|'+flow.target_id)
                  }
                }}
                onNodeClick={(_,node)=>{
                  setHighlightedFlowComponent(node.id)
                  setSelectedFlow('');setExpandedFlowPair('')
                  setComponentInspectId(node.id);setComponentInspectTab('passport')
                }}
                onPaneClick={()=>{setHighlightedFlowComponent('');setSelectedFlow('');setExpandedFlowPair('')}}>
                <AutoFit
                  maxFitZoom={renderedFlowComponentIds.size<=2?0.9:1}
                  focusIds={flowViewportFocusIds}
                  layoutKey={flowLayoutOrientation+':'+flowLayoutDensity+':'+renderedFlows.map(f=>f.id+f.source_id+f.target_id).join('|')}
                />
                <Background gap={20}/><Controls showInteractive={false}/>
              </ReactFlow>
            }
            {!effectiveFlowOverview&&!renderedFlowComponentIds.size&&
              <div className="diagramEmptyState" role="status">Нет потоков для выбранных фильтров. Сбросьте фокус или фильтр достоверности.</div>}
          </div>}
          {flowView==='diagram'&&flowEditMode&&(!viewSystem?<section className="diagramEditorEntry" role="region" aria-label="Выбор информационной системы для редактора потоков">
            <h3>Выберите информационную систему</h3>
            <label>Информационная система <select aria-label="Выбрать ИС для редактора потоков" value={viewSystem} onChange={e=>setViewSystem(e.target.value)}><option value="">Выберите ИС</option>{objects.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          </section>:<ArchitectureBoard demoMode={!tokenReady} key={'flow-editor:'+viewSystem} onDraftStateChange={setBoardHasPendingChanges} systemId={viewSystem} ownerName={objects.find(o=>o.id===viewSystem)?.name||''} ownerBySystemId={Object.fromEntries(objects.map(o=>[o.id,o.name]))} items={infra.filter(i=>editorFlowNodeIds.has(i.id))} networks={segments} interfaces={nics} flows={flows} savedPositions={componentCanvasPositions[viewSystem]||{}} onPositionChange={node=>moveComponentOnCanvas(viewSystem,node)} request={request} onEditNetwork={id=>{const segment=segments.find(n=>n.id===id);if(segment)editNetwork(segment)}} onCommitted={async()=>{setInfra(await request<Infra[]>('/api/infra'));setFlows(await request<Flow[]>('/api/flows'));setSegments(await request<Segment[]>('/api/networks'));setNics(await request<Nic[]>('/api/network-interfaces'))}}/>)}
          {expandedFlowPair&&<section className="expandedFlowPanel" aria-label="Потоки выбранной группы"><div className="expandedFlowHead"><div><strong>Потоки выбранного направления</strong><small>{infra.find(i=>i.id===expandedFlowPair.split('|')[0])?.name||'Источник'} → {infra.find(i=>i.id===expandedFlowPair.split('|')[1])?.name||'Получатель'} · {visibleFlows.filter(f=>f.source_id+'|'+f.target_id===expandedFlowPair).length} связей</small></div><button type="button" onClick={()=>setExpandedFlowPair('')}>Свернуть ×</button></div>{visibleFlows.filter(f=>f.source_id+'|'+f.target_id===expandedFlowPair).map(f=><div className="expandedFlowRow" key={f.id}><button type="button" aria-pressed={selectedFlow===f.id} onClick={()=>setSelectedFlow(f.id)}>{f.name} · {f.protocol||'Протокол не указан'} · {f.port||'порт ?'} · {f.security||'защита не указана'}</button><button type="button" onClick={()=>{setSelectedFlow(f.id);setExpandedFlowPair('');setNetworkPathOpen(false);setFlowDataOpen(true)}}>Атрибуты</button><button type="button" onClick={()=>{setExpandedFlowPair('');editFlow(f)}}>Редактировать</button></div>)}</section>}

          {flowView==='cards'&&<><div className="workspaceActionBar">
            <button type="button" disabled={mapNavigationLocked} onClick={()=>{
              if(!leaveWorkspace())return
              setNetworkPathOpen(false);setDataTab('matrix');setFlowDataOpen(true)
            }}>Матрица потоков и атрибутов</button>
          </div><div className="registrySplit" role="region" aria-label="Реестр технических потоков">
            <div className="registryScroll"><table className="workspaceTable systemsTable"><thead><tr><th>Поток</th><th>Источник</th><th>Получатель</th><th>Протокол</th></tr></thead><tbody>
              {visibleFlows.map(flow=><tr key={flow.id} className={selectedFlow===flow.id?'inspectedRow':''} onClick={()=>setSelectedFlow(flow.id)}>
                <td><button type="button" className="entityName" aria-pressed={selectedFlow===flow.id}>{flow.name}</button></td>
                <td>{infra.find(i=>i.id===flow.source_id)?.name||'—'}</td><td>{infra.find(i=>i.id===flow.target_id)?.name||'—'}</td><td>{[flow.protocol,flow.port].filter(Boolean).join(' · ')||'—'}</td>
              </tr>)}</tbody></table>{!visibleFlows.length&&<p role="status">Потоки не найдены.</p>}</div>
            {currentFlow&&<RegistrySelection kind="Поток данных" title={currentFlow.name} onClose={()=>setSelectedFlow('')} actions={(!tokenReady||canWrite('flows'))&&<ActionButton action="edit" label="Редактировать" onClick={()=>editFlow(currentFlow)}/>}>
              <p className="panelRoute"><span>{infra.find(i=>i.id===currentFlow.source_id)?.name||'Источник не указан'}</span> → <span>{infra.find(i=>i.id===currentFlow.target_id)?.name||'Получатель не указан'}</span></p>
              <div className="workspaceActionBar">
                <a className="flowMapLink" onClick={event=>{
                  if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
                  event.preventDefault()
                  setFlowView('diagram');setFlowFocusOnly(true);setFlowDetailPreference('components')
                }} href={withBusinessAreas(workspaceRouteUrl('flows',viewSystem, '', false,currentFlow.id),areaIds)}>На карте</a>
                {flowTools}
              </div><p>{currentFlow.data_description}</p><dl>
                <dt>Защита</dt><dd>{currentFlow.security||'—'}</dd><dt>Достоверность</dt><dd>{currentFlow.verification}</dd>
                <dt>Периодичность</dt><dd>{currentFlow.schedule||'Не указана'}</dd>
                <dt>Зона источника</dt><dd>{segmentName(nics.find(n=>n.item_id===currentFlow.source_id)?.zone_id||null)}</dd>
                <dt>Зона получателя</dt><dd>{segmentName(nics.find(n=>n.item_id===currentFlow.target_id)?.zone_id||null)}</dd>
              </dl>{tokenReady&&canSee('knowledge')&&<WikiLinksDisclosure key={'flow:'+currentFlow.id} entityType="flow" entityId={currentFlow.id} entityName={currentFlow.name} configured={wikiConfigured} publicUrl={wikiPublicUrl||import.meta.env.VITE_WIKI_URL||''} canEdit={canWrite('knowledge')} request={request}/>}
              {canWrite('flows')&&<ActionBar><ActionButton action="add" label="Добавить обмен между этими компонентами" onClick={()=>addExchangeOnRoute(currentFlow)}/></ActionBar>}
            </RegistrySelection>}
          </div></>}
        </>}
      </section>}
      </>}
    </main>
    {systemDataId&&<SystemDataMap request={request} systems={objects} components={infra} flows={flows} processes={processes} initialSystemId={systemDataId} onClose={()=>setSystemDataId('')} onOpenFlow={id=>{setSelectedFlow(id);setSystemDataId('');setFlowDataOpen(true)}}/>}
    {networkPathOpen&&<NetworkPathCatalog security={securityTab} systems={objects} canEditAssets={canWrite('networks')} request={request} flows={flows} components={infra} interfaces={nics} segments={segments} initialFlowId={selectedFlow} onClose={()=>{setSecurityTab(false);setNetworkPathOpen(false)}}/>}
    {flowDataOpen&&<FlowDataCatalog canEdit={canEditFlowAttributes} canSeedDemo={canSeedFlowAttributes} demo={!tokenReady} initialTab={dataTab} request={request} flows={flows} systems={objects} components={infra} processes={processes} initialFlowId={selectedFlow} onClose={()=>{setDataTab('map');setFlowDataOpen(false)}}/>}
    {inspectorOpen&&<><aside className={inspectorExpanded ? "details detailsExpanded" : "details"} aria-label="Карточка архитектурного объекта">
      <div className="inspectorToolbar"><div className="sideLabel">{panelTab==='knowledge'?'Документация ИС':'Информационная система'}</div><ActionBar>
        {detail&&panelTab==='overview'&&canWrite('systems')&&<ActionButton action="edit" label="Редактировать паспорт КИС" onClick={()=>editPassport(detail)}/>}
        <ActionButton action={inspectorExpanded?'collapse':'expand'} label={inspectorExpanded?'Свернуть карточку':'Развернуть карточку'} onClick={()=>setInspectorExpanded(v=>!v)}/>
        <ActionButton action="close" label="Закрыть правую панель" onClick={()=>{setInspectorOpen(false);setInspectorExpanded(false)}}/>
      </ActionBar></div>
      {detail ? <>
        <h2 className="systemPassportLogo"><SystemLogo size="normal" logo={logoFromAttributes(detail.attributes)}/>{detail.name}</h2><span className="tag">{detail.kind}</span>
        <div className="inspectorTabs">
          <button className={panelTab==='overview'?'current':''} onClick={()=>setPanelTab('overview')}>Обзор</button>
          {detail.kind==='system'&&canSee('systems')&&<button className={panelTab==='perspectives'?'current':''} onClick={()=>setPanelTab('perspectives')}>Ракурсы</button>}
          <button className={panelTab==='components'?'current':''} onClick={()=>setPanelTab('components')}>Компоненты</button>
          <button className={panelTab==='flows'?'current':''} onClick={()=>setPanelTab('flows')}>Потоки</button>
          <button className={panelTab==='contracts'?'current':''} onClick={()=>setPanelTab('contracts')}>Договоры и лицензии</button>
          <button className={panelTab==='technologies'?'current':''} onClick={()=>setPanelTab('technologies')}>Технологический стек</button>
          <button className={panelTab==='monitoring'?'current':''} onClick={()=>setPanelTab('monitoring')}>Мониторинг</button>
          <button className={panelTab==='incidents'?'current':''} onClick={()=>setPanelTab('incidents')}>Инциденты</button><button className={panelTab==='knowledge'?'current':''} onClick={()=>setPanelTab('knowledge')}>База знаний</button>
        </div>
        {panelTab==='perspectives'&&detail.kind==='system'&&canSee('systems')&&<PerspectivePanel row={perspectiveFacts.get(detail.id)} view={activePerspective} access={perspectiveAccess} availability={perspectiveAvailability(activePerspective,factCollections)} onRetry={()=>{setError('');void refresh().catch(e=>setError(String(e)))}} onChange={setPerspective}
          onOpenProcess={id=>{if(leaveWorkspace())setBusinessPassportId(id)}}
          onOpenComponent={id=>{if(leaveWorkspace()){setComponentInspectId(id);setComponentInspectTab('passport')}}}
          onOpenFlow={openFlowCard}
          onOpenData={()=>{if(leaveWorkspace())setSystemDataId(detail.id)}}
          onOpenNetwork={id=>{if(leaveWorkspace()){setLayer('networks');setNetworkFilter('');setNetworkTypeFilter('all');setNetworkDetailId(id)}}}/>}
        {panelTab==='contracts'&&detail&&<SystemCommercial key={detail.id} systemId={detail.id} request={request} readOnly={!canWrite('systems')}/>}
        {panelTab==='technologies'&&detail&&<SystemTechStack key={detail.id} systemId={detail.id} components={infra} readOnly={!canWrite('systems')} request={request}/>}
        {panelTab==='monitoring'&&detail&&<MonitoringPanel targetType="system" targetId={detail.id} request={request} systems={objects.map(o=>({id:o.id,name:o.name}))}/>}
        {panelTab==='incidents'&&detail&&<Incidents readOnly={!canWrite('incidents')} request={request} systems={objects} components={infra} networks={segments} flows={flows} context={{entity_type:'system',entity_id:detail.id}}/>}
        {panelTab==='knowledge'&&(tokenReady&&canSee('knowledge')?<WikiLinksPanel key={'system:'+detail.id} entityType="system" entityId={detail.id} entityName={detail.name} configured={wikiConfigured} publicUrl={wikiPublicUrl||import.meta.env.VITE_WIKI_URL||''} canEdit={canWrite('knowledge')} request={request}/>:<p role="status">Для документации необходим доступ к базе знаний.</p>)}
        {panelTab==='overview'&&<>{tokenReady&&canSee('systems')&&<button type="button" onClick={()=>setCmdbPassportId('system:'+detail.id)}>Управление КЕ</button>}{tokenReady&&detail.kind==='system'&&canSee('systems')&&<ArchitectureDocumentButton key={detail.id} systemId={detail.id} systemName={detail.name} request={request}/>}<SystemSecuritySummary profile={readSystemSecurity(detail.attributes)}/><h3>Назначение</h3><p>{detail.description||'Описание не указано'}</p><h3>Статус</h3><p>{detail.status}</p>
          {canSee('business')&&linkedProcesses.length>0&&
            <section aria-label="Связанные бизнес-процессы">
              <h3>Связанные бизнес-процессы</h3>
              {linkedProcesses.map(process=>
                <button type="button" key={process.id} onClick={()=>setBusinessPassportId(process.id)}>{process.name}</button>)}
            </section>}
          {canSee('home')&&<button type="button" onClick={()=>openSystemDependencies(detail.id)}>Схема зависимостей</button>}
          <div className="statPills"><span>{detailItems.length} компонентов</span><span>{flows.filter(f=>detailItems.some(i=>i.id===f.source_id||i.id===f.target_id)).length} потоков</span></div>
          {layer==='infrastructure'&&viewSystem===detail.id?<div className="currentContext" role="status">Архитектура этой ИС уже открыта</div>:<button className="primary" onClick={()=>{if(!leaveWorkspace())return;setViewSystem(detail.id);setComponentView('diagram');setLayer('infrastructure');setInspectorOpen(false)}}>{layer==='infrastructure'?'Показать компоненты этой ИС →':'Перейти к архитектуре ИС →'}</button>}</>}
        {panelTab==='components'&&<>{detailItems.map(i=><article className="inspectorItem" key={i.id}><strong>{i.name}</strong><small>{i.kind} · {String(i.details.environment||'—')} · {String(i.details.security_zone||'Зона не указана')}</small></article>)}
          {!detailItems.length&&<p>Компонентов пока нет</p>}</>}
        {panelTab==='flows'&&<><button type="button" className="primary" onClick={()=>{setSystemDataId(detail.id);setInspectorOpen(false)}}>Карта потоков и атрибутов ИС</button>{flows.filter(f=>detailItems.some(i=>i.id===f.source_id||i.id===f.target_id)).map(f=><article className="inspectorItem" key={f.id}><strong>{f.name}</strong><small>{infra.find(i=>i.id===f.source_id)?.name} → {infra.find(i=>i.id===f.target_id)?.name}</small><small>{f.protocol} / {f.security}</small></article>)}</>}
      </>:<p className="hint">Система недоступна или ещё загружается.</p>}
      <div className="disclaimer">Architecture Hub · Реестр архитектуры</div>
    </aside></>}
    {kisOpen&&<div className="editorBackdrop" onClick={()=>setKisOpen(false)}><div className="editorDialog" role="dialog" aria-modal="true" aria-label="Импорт карточки ИС" onClick={e=>e.stopPropagation()}>
      <DrawerHeader title="Импорт карточки ИС (.xlsx)" onClose={()=>setKisOpen(false)}/>
      {!tokenReady?<p className="hint demoWriteNotice" role="status">Файлы нельзя выбрать или отправить в демонстрационном режиме. Для импорта войдите в рабочее пространство с правом на импорт.</p>:canWrite('import')&&<>
      <p className="hint">Файл отправляется на сервер Architecture Hub для разбора. Проверьте результат: записи создаются только после подтверждения импорта.</p>
      <input type="file" accept=".xlsx" onChange={e=>{setKisFile(e.target.files?.[0]||null);setKisPreview(null);setKisResult('');setKisError('')}}/>
      <button className="primary" disabled={!kisFile||kisBusy} onClick={previewKis}>{kisBusy?'Обработка…':'Предварительный просмотр'}</button>
      {kisError&&<div className="kisError" role="alert"><strong>Не удалось обработать КИС</strong><p>{kisError}</p><p>Проверьте адрес API в настройках Vite и журнал FastAPI.</p></div>}
      {kisPreview&&<div className="kisPreview"><h3>{kisPreview.preview.system_name||'Название не найдено'}</h3>
        <p>Листов: {kisPreview.preview.sheet_names.length} · ВМ: {kisPreview.preview.vms.length} · СУБД: {kisPreview.preview.databases.length} · Сетевых записей: {kisPreview.preview.network_rules.length}</p>
        <h3>Паспорт</h3>{Object.entries(kisPreview.preview.fields).slice(0,30).map(([k,v])=><p key={k}><strong>{k}</strong>: {String(v)}</p>)}
        <h3>ВМ (первые 15)</h3>{kisPreview.preview.vms.slice(0,15).map((v:any,i:number)=><p key={i}>{v.E||'без DNS'} · {v.C||'—'} · {v.D||'без роли'}</p>)}
        <h3>СУБД</h3>{kisPreview.preview.databases.slice(0,15).map((d:any,i:number)=><p key={i}>{d.E||'—'} · {d.C||'—'}</p>)}
        <p className="hint">Сетевые правила и контакты не записываются автоматически. Импорт добавляет только новые системы и компоненты, не изменяя существующие записи.</p>
        <button className="primary" disabled={kisBusy||!kisPreview.preview.system_name} onClick={importKis}>Подтвердить импорт</button>
      </div>}
      {kisResult&&<p role="status">{kisResult}</p>}
      </>}
    </div></div>}
    {passportEditId&&<div className="editorBackdrop" onClick={()=>setPassportEditId('')}>
      <div className="editorDialog passportDialog" role="dialog" aria-modal="true" aria-label="Редактор паспорта КИС" onClick={e=>e.stopPropagation()}>
        <DrawerHeader title="Паспорт информационной системы" onClose={()=>setPassportEditId('')}/>
        {tokenReady?<p className="hint">Изменения сохраняются в реестре Architecture Hub и попадут в следующий экспорт КИС.</p>:<p className="hint demoWriteNotice" role="status">Пробное редактирование. Изменения не сохраняются, логотип нельзя выбрать.</p>}
        <form className="detailForm" onSubmit={savePassport}>
          <label>Название ИС<input required maxLength={250} value={passportDraft.name} onChange={e=>setPassportDraft({...passportDraft,name:e.target.value})}/></label>
          <label>Описание<textarea value={passportDraft.description} maxLength={4000} onChange={e=>setPassportDraft({...passportDraft,description:e.target.value})}/></label>
          <div className="systemLogoUpload"><strong>Логотип ИС</strong><div className="systemLogoPreview"><SystemLogo size="large" logo={passportDraft.logo||undefined}/><div><label>Выбрать изображение<input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Загрузить логотип ИС" disabled={!tokenReady||passportSaving||passportLogoPreparing} onChange={async event=>{const field=event.currentTarget;const file=field.files?.[0];if(!file)return;setPassportLogoPreparing(true);setPassportLogoError('');try{const logo=await prepareSystemLogo(file);setPassportDraft(previous=>({...previous,logo}))}catch(error){setPassportLogoError(String(error instanceof Error?error.message:error))}finally{field.value='';setPassportLogoPreparing(false)}}}/></label><p className="logoHint">PNG, JPG или WebP до 4 МБ. Логотип автоматически уменьшается для схем и реестра.</p>{passportDraft.logo&&<button type="button" onClick={()=>{setPassportDraft(previous=>({...previous,logo:''}));setPassportLogoError('')}} disabled={passportSaving||passportLogoPreparing}>Удалить логотип</button>}</div></div>{passportLogoPreparing&&<small role="status">Подготавливаю изображение…</small>}{passportLogoError&&<p role="alert">{passportLogoError}</p>}</div>
          <label>Статус<select value={passportDraft.status} onChange={e=>setPassportDraft({...passportDraft,status:e.target.value})}><option value="active">Действует</option><option value="draft">Черновик</option><option value="planned">Планируется</option><option value="retired">Выведена</option></select></label>
          <SystemSecurityEditor value={passportDraft.security} onChange={security=>setPassportDraft(previous=>({...previous,security}))}/>
          <h3>Поля карточки КИС</h3>
          {Object.entries(passportDraft.fields).filter(([key])=>key!=='Название ИС').map(([key,value])=><label key={key}>{key}<input value={value} onChange={e=>setPassportDraft({...passportDraft,fields:{...passportDraft.fields,[key]:e.target.value}})}/></label>)}
          <button className="primary" disabled={!tokenReady||passportSaving||passportLogoPreparing}>{passportSaving?'Сохранение…':'Сохранить паспорт'}</button>
        </form>
      </div>
    </div>}
    {componentInspectId&&(()=>{
      const component=infra.find(i=>i.id===componentInspectId)
      if(!component)return null
      const system=objects.find(o=>o.id===component.system_id)
      const interfaces=nics.filter(n=>n.item_id===component.id)
      const connected=flows.filter(f=>f.source_id===component.id||f.target_id===component.id)
      return <div className="editorBackdrop" onClick={closeComponentInspector}>
        <div className="editorDialog componentInspector architectureDrawer" role="dialog" aria-modal="true" aria-label={'Карточка компонента '+component.name} onClick={e=>e.stopPropagation()}>
          <DrawerHeader context={component.kind+' · '+(system?.name||'Система не найдена')} title={component.name}
            onClose={closeComponentInspector} closeLabel="Закрыть карточку компонента"
            actions={componentInspectTab==='passport'&&!componentEditing&&
              <ActionButton action="edit" label="Редактировать паспорт" onClick={()=>startComponentEdit(component)}/>}/>
          <InspectorTabs groupId={componentTabGroupId} label="Разделы карточки" className="componentInspectorTabs"
            options={([{id:'passport',label:'Паспорт'},{id:'network',label:'Сети'},{id:'flows',label:'Потоки'},
              {id:'monitoring',label:'Мониторинг'},{id:'cmdb',label:'Влияние CMDB'},{id:'governance',label:'Управление КЕ'},
              ...(tokenReady&&canSee('knowledge')?[{id:'knowledge',label:'База знаний'} as const]:[]),{id:'incidents',label:'Инциденты'}] as const)} active={componentInspectTab} onSelect={setComponentInspectTab}/>
          <InspectorTabPanel groupId={componentTabGroupId} name="passport" active={componentInspectTab==='passport'}>{componentInspectTab==='passport'&&<section>{component.kind==='vm'&&<div><h3>Состав ВМ</h3>{infra.filter(i=>i.parent_id===component.id).map(i=><button type="button" key={i.id} onClick={()=>openRelatedComponent(i.id)}>{i.name}</button>)}{!infra.some(i=>i.parent_id===component.id)&&<p>Размещённых компонентов нет.</p>}{canWrite('infrastructure')&&<button onClick={()=>{closeComponentInspector();openResourceMap(component.system_id)}}>К размещению компонентов</button>}</div>}<div className="componentPassportHealth"><strong>Полнота паспорта</strong><span>{[component.description?.trim(),String(component.details.environment||'').trim(),String(component.details.security_zone||'').trim(),interfaces.length>0,connected.length>0].filter(Boolean).length} из 5 критериев</span><small>{[!component.description?.trim()&&'Описание',!String(component.details.environment||'').trim()&&'Контур',!String(component.details.security_zone||'').trim()&&'Зона безопасности',!interfaces.length&&'Сетевые интерфейсы',!connected.length&&'Потоки данных'].filter(Boolean).length?'Требуют заполнения: '+[!component.description?.trim()&&'описание',!String(component.details.environment||'').trim()&&'контур',!String(component.details.security_zone||'').trim()&&'зона безопасности',!interfaces.length&&'сетевые интерфейсы',!connected.length&&'потоки данных'].filter(Boolean).join(', '):'Основные сведения заполнены'}</small><div className="componentPassportLinks"><button type="button" onClick={()=>selectPassportSection('network')}>Сетевые интерфейсы ({interfaces.length})</button><button type="button" onClick={()=>selectPassportSection('flows')}>Потоки ({connected.length})</button></div></div>{componentEditing&&<form className="detailForm" onSubmit={e=>{e.preventDefault();void saveComponentEdit(component)}}><h3>Основные сведения</h3><label>Название<input required value={componentDraft.name} onChange={e=>setComponentDraft({...componentDraft,name:e.target.value})}/></label><label>Описание<textarea value={componentDraft.description} onChange={e=>setComponentDraft({...componentDraft,description:e.target.value})}/></label><h3>Основные параметры реестра</h3><div className="componentStandardFields">{(['owner','responsible','sla','environment','security_zone','criticality','hostname','ip_address','os','version','location'] as const).map(key=><label key={key}>{componentFieldLabels[key]}<input value={String(componentDraft.details[key]??'')} onChange={e=>setComponentDraft(d=>({...d,details:{...d.details,[key]:e.target.value}}))}/></label>)}</div><h3>Дополнительные характеристики</h3><div className="componentFieldGroups" role="group" aria-label="Группы характеристик">{([['all','Все'],['network','Сеть'],['system','Система'],['other','Прочие']] as const).map(([id,label])=><button type="button" key={id} aria-pressed={componentFieldGroup===id} className={componentFieldGroup===id?'current':''} onClick={()=>setComponentFieldGroup(id)}>{label}</button>)}</div>{Object.entries(componentDraft.details).filter(([key])=>!['owner','responsible','sla','environment','security_zone','criticality','hostname','ip_address','os','version','location'].includes(key)).filter(([key])=>componentFieldGroup==='all'||(componentFieldGroup==='network'?componentNetworkKeys.has(key):componentFieldGroup==='system'?componentSystemKeys.has(key):!componentNetworkKeys.has(key)&&!componentSystemKeys.has(key))).map(([key,value])=><div key={key} className="componentFieldEditor"><label>{componentFieldLabels[key]||key}<input value={typeof value==='string'?value:JSON.stringify(value)??''} readOnly={value!==null&&typeof value==='object'} title={value!==null&&typeof value==='object'?'Сложное значение доступно только для просмотра':'Значение параметра'} onChange={e=>setComponentDraft(d=>({...d,details:{...d.details,[key]:e.target.value}}))}/></label><button type="button" onClick={()=>{if(!window.confirm('Удалить параметр «'+key+'»?'))return;setComponentDraft(d=>{const details={...d.details};delete details[key];return {...d,details}})}}>Удалить</button></div>)}<div className="componentFieldEditor"><label>Новый параметр<input placeholder="Например, версия ПО" value={newComponentField} onChange={e=>setNewComponentField(e.target.value)}/></label><button type="button" disabled={!newComponentField.trim()||Object.keys(componentDraft.details).includes(newComponentField.trim())} onClick={()=>{const key=newComponentField.trim();if(!key)return;setComponentDraft(d=>({...d,details:{...d.details,[key]:''}}));setNewComponentField('')}}>Добавить</button></div><div><button type="submit" className="primary" disabled={componentSaving||!componentDraft.name.trim()}>{componentSaving?'Сохранение…':'Сохранить'}</button><button type="button" onClick={()=>setComponentDraftOwner('')}>Отмена</button></div></form>}<p>{component.description||'Описание не заполнено'}</p><dl className="componentFacts"><dt>Система</dt><dd>{system?.name||'Не указана'}</dd><dt>Тип</dt><dd>{component.kind}</dd><dt>Контур</dt><dd>{String(component.details.environment||'Не указан')}</dd><dt>Родительский компонент</dt><dd>{infra.find(i=>i.id===component.parent_id)?.name||'Не указан'}</dd><dt>Зона безопасности</dt><dd>{String(component.details.security_zone||'Не указана')}</dd><dt>VRF</dt><dd>{String(component.details.vrf||'Не указан')}</dd></dl><h3>Дополнительные характеристики</h3>{Object.entries(component.details).filter(([key])=>!['environment','security_zone','vrf'].includes(key)).length?<dl className="componentFacts">{Object.entries(component.details).filter(([key])=>!['environment','security_zone','vrf'].includes(key)).map(([key,value])=><React.Fragment key={key}><dt>{key}</dt><dd>{value===null||value===undefined||value===''?'Не указано':typeof value==='object'?JSON.stringify(value):String(value)}</dd></React.Fragment>)}</dl>:<p className="hint">Дополнительные параметры пока не заполнены.</p>}<div className="componentInspectorStats"><span>Интерфейсы: {interfaces.length}</span><span>Входящие: {connected.filter(f=>f.target_id===component.id).length}</span><span>Исходящие: {connected.filter(f=>f.source_id===component.id).length}</span></div></section>}</InspectorTabPanel>
          <InspectorTabPanel groupId={componentTabGroupId} name="network" active={componentInspectTab==='network'}>{componentInspectTab==='network'&&<section><h3>Сетевые интерфейсы</h3>{interfaces.length?interfaces.map(n=><article className="inspectorItem" key={n.id}><strong>{n.name} – {n.ip_address||'IP не указан'}</strong><small>VRF: {segments.find(x=>x.id===n.vrf_id)?.name||'Не указана'} · VLAN: {segments.find(x=>x.id===n.vlan_id)?.name||'Не указан'}</small><small>Зона: {segments.find(x=>x.id===n.zone_id)?.name||'Не указана'}</small></article>):<p>Интерфейсы пока не описаны.</p>}<button type="button" onClick={()=>openSection('topology')}>Открыть топологию</button></section>}</InspectorTabPanel>
          <InspectorTabPanel groupId={componentTabGroupId} name="flows" active={componentInspectTab==='flows'}>{componentInspectTab==='flows'&&<section><div className="componentFlowHeader"><h3>Известные зависимости</h3><ActionBar>
            <ActionButton action="outgoing" label="Создать исходящий поток" className="primary" onClick={()=>{if(!mayLeaveComponentPassport())return;setComponentDraftOwner('');editFlow();setFlowSource(component.id)}}/>
            <ActionButton action="incoming" label="Создать входящий поток" onClick={()=>{if(!mayLeaveComponentPassport())return;setComponentDraftOwner('');editFlow();setFlowTarget(component.id)}}/>
          </ActionBar></div>{connected.length?connected.map(f=>{const outgoing=f.source_id===component.id;const peer=infra.find(i=>i.id===(outgoing?f.target_id:f.source_id));return <article className="inspectorItem" key={f.id}><strong>{outgoing?'→ Исходящий':'← Входящий'}: {peer?.name||'Неизвестный компонент'}</strong><small>{f.name} · {f.protocol||'Протокол не указан'} · {f.port||'Порт не указан'} · {f.verification}</small><button type="button" onClick={()=>{if(!leaveWorkspace())return;setViewSystem(component.system_id);setFlowView('cards');setSelectedFlow(f.id);setLayer('flows')}}>Открыть поток</button>{peer&&<button type="button" onClick={()=>openRelatedComponent(peer.id)}>Связанный компонент</button>}</article>}):<p>Описанных потоков нет – это не подтверждает отсутствие зависимостей.</p>}</section>}</InspectorTabPanel>
          <InspectorTabPanel groupId={componentTabGroupId} name="monitoring" active={componentInspectTab==='monitoring'}><MonitoringPanel targetType="component" targetId={component.id} request={request} systems={objects.map(o=>({id:o.id,name:o.name}))}/></InspectorTabPanel>
          <InspectorTabPanel groupId={componentTabGroupId} name="cmdb" active={componentInspectTab==='cmdb'}><InspectorErrorBoundary key={component.id+':cmdb'}>{(!tokenReady?<p role="status">Войдите, чтобы посмотреть зависимости CMDB.</p>:<CmdbImpact ciId={'component:'+component.id} request={request} onOpenComponent={openRelatedComponent}/>)}</InspectorErrorBoundary></InspectorTabPanel>
          <InspectorTabPanel groupId={componentTabGroupId} name="governance" active={componentInspectTab==='governance'}><InspectorErrorBoundary key={component.id+':governance'}>{(!tokenReady?<p role="status">Войдите, чтобы посмотреть паспорт КЕ и историю изменений.</p>:<CmdbRecord ciId={'component:'+component.id} request={request} canEdit={canWrite('systems')} canManageSchema={canWrite('systems')&&(authProfile?.role==='admin'||authProfile?.auth_kind==='development')}/>)}</InspectorErrorBoundary></InspectorTabPanel>
          {tokenReady&&canSee('knowledge')&&<InspectorTabPanel groupId={componentTabGroupId} name="knowledge" active={componentInspectTab==='knowledge'}><WikiLinksPanel key={'component:'+component.id} entityType="component" entityId={component.id} entityName={component.name} configured={wikiConfigured} publicUrl={wikiPublicUrl||import.meta.env.VITE_WIKI_URL||''} canEdit={canWrite('knowledge')} request={request}/></InspectorTabPanel>}
          <InspectorTabPanel groupId={componentTabGroupId} name="incidents" active={componentInspectTab==='incidents'}><Incidents readOnly={!canWrite('incidents')} request={request} systems={objects} components={infra} networks={segments} flows={flows} context={{entity_type:'component',entity_id:component.id}}/></InspectorTabPanel>
        </div>
      </div>
    })()}
    {businessPassportId&&<BusinessProcessPassport key={businessPassportId} processId={businessPassportId}
      processes={processes} systems={objects} components={infra} flows={flows}
      request={request} canEdit={tokenReady&&canWrite('business')}
      onOpenCmdb={tokenReady&&canSee('systems')?()=>{if(leaveWorkspace())setCmdbPassportId('process:'+businessPassportId)}:undefined}
      linkedSystemIds={businessLinks.filter(link=>link.process_id===businessPassportId).map(link=>link.system_id)}
      onOpenSystem={canSee('systems')?id=>{
        if(!leaveWorkspace())return
        setEquipmentOpen(false);setSystemsShowTechnologyInventory(false);setViewSystem('')
        setSelected(id);setInspectorOpen(true);setLayer('systems')
      }:undefined}
      onEditLinks={tokenReady&&canWrite('business')?()=>{
        const process=processes.find(item=>item.id===businessPassportId)
        if(process&&leaveWorkspace())openBusinessEditor(process)
      }:undefined}
      onClose={()=>setBusinessPassportId('')}
      onSaved={saved=>setBusinessPassports(previous=>{
        const next=previous.filter(p=>p.process_id!==saved.process_id)
        next.push(saved)
        return next
      })}/>}
    {cmdbPassportId&&tokenReady&&canSee('systems')&&(()=>{
      const [kind,id]=cmdbPassportId.split(':')
      const row=kind==='system'?objects.find(o=>o.id===id):kind==='process'&&canSee('business')?processes.find(o=>o.id===id):
        kind==='flow'&&canSee('flows')?flows.find(o=>o.id===id):
        kind==='segment'&&canSee('networks')?segments.find(o=>o.id===id&&['zone','vlan','vrf'].includes(o.kind)):undefined
      const editLayer=kind==='flow'?'flows':kind==='segment'?'networks':'systems'
      return row?<CmdbPassportDrawer key={cmdbPassportId} ciId={cmdbPassportId} name={row.name} request={request}
        canEdit={canWrite(editLayer)} canManageSchema={canWrite('systems')&&(authProfile?.role==='admin'||authProfile?.auth_kind==='development')}
        onClose={()=>{setCmdbPassportId('');setQualityRefresh(v=>v+1)}}/>:null
    })()}
    {businessEditorOpen&&<div className="editorBackdrop" onClick={()=>!businessSaving&&setBusinessEditorOpen(false)}><div className="editorDialog architectureDrawer" role="dialog" aria-modal="true" aria-label="Редактор бизнес-процесса" onClick={e=>e.stopPropagation()}><DrawerHeader context={processes.find(p=>p.id===businessEditId)?.name}
      title={businessEditId?'Редактировать бизнес-процесс':'Новый бизнес-процесс'} busy={businessSaving}
      onClose={()=>setBusinessEditorOpen(false)}/>{!tokenReady&&<p className="hint demoWriteNotice" role="status">Можно попробовать заполнить форму. Изменения нельзя сохранить: это вымышленные данные.</p>}<form className="detailForm" onSubmit={saveBusinessProcess}><label>Категория<select aria-label="Категория бизнес-процесса" value={businessCategoryId} onChange={e=>setBusinessCategoryId(e.target.value)}><option value="">Выберите категорию</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></label><label>Новая категория (если отсутствует в списке)<input aria-label="Новая категория бизнес-процесса" value={businessNewCategory} onChange={e=>setBusinessNewCategory(e.target.value)} placeholder="Создать новую категорию"/></label><label>Название<input required value={businessName} onChange={e=>setBusinessName(e.target.value)}/></label><label>Описание<textarea value={businessDescription} onChange={e=>setBusinessDescription(e.target.value)}/></label><label>Связать с ИС (необязательно)<select value={businessSystemId} onChange={e=>setBusinessSystemId(e.target.value)}><option value="">Без новой связи</option>{objects.filter(o=>o.kind==='system').map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>{businessError&&<p role="alert">{businessError}</p>}<button className="primary" disabled={businessSaving||(!businessCategoryId&&!businessNewCategory.trim())}>{businessSaving?'Сохранение…':'Сохранить бизнес-процесс'}</button></form></div></div>}
    {createObjectOpen&&<div className="editorBackdrop" onClick={()=>setCreateObjectOpen(false)}>
      <div className="editorDialog" role="dialog" aria-modal="true" aria-label="Создать объект архитектуры" onClick={event=>event.stopPropagation()}>
        <div className="dialogHead"><h2>Новый объект</h2><button type="button" onClick={()=>setCreateObjectOpen(false)}>Закрыть ×</button></div>
        {!tokenReady&&<p className="hint demoWriteNotice" role="status">Можно попробовать заполнить форму. Изменения нельзя сохранить: это вымышленные данные.</p>}
        <form className="detailForm" onSubmit={addObject}>
        
        <input aria-label="Название" placeholder="Название системы" value={name} onChange={e => setName(e.target.value)} required />
        <select aria-label="Тип" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="system">ИТ-система</option>
          <option value="database">База данных</option><option value="integration">Интеграция</option>
          <option value="service">Сервис</option><option value="other">Другое</option>
        </select>
        <textarea aria-label="Описание" placeholder="Описание (необязательно)" value={description} onChange={e => setDescription(e.target.value)} rows={3} />
        <button className="primary" disabled={!tokenReady||busy}>+ Добавить</button>
      </form>
      </div>
    </div>}
    {registryOpen&&<div className="editorBackdrop" onClick={dismissRegistryEditor}>
      <div className="editorDialog registryDialog architectureDrawer" role="dialog" aria-modal="true" aria-label={registryOpen==='network'?'Редактор сети':'Редактор потока'}
        onClick={e=>e.stopPropagation()} onChangeCapture={()=>setRegistryDirty(true)}
        onKeyDownCapture={event=>{if(event.key!=='Escape')return;event.preventDefault();event.stopPropagation();dismissRegistryEditor()}}>
        <DrawerHeader context={(registryOpen==='network'?'Сеть':'Поток данных')+(registryEditName?' · '+registryEditName:'')}
          title={registryOpen==='network'?(networkEditId?'Редактировать сеть':'Создать сеть'):(flowEditId?'Редактировать поток':'Создать поток')}
          onClose={dismissRegistryEditor} closeLabel="Закрыть редактор"/>
        {!tokenReady&&<p className="hint demoWriteNotice" role="status">Демонстрационный режим – изменения нельзя сохранить. Для записи в реестр войдите в рабочее пространство с правом редактирования.</p>}
        <form ref={registryFormRef} className="detailForm" onSubmit={saveRegistry}>
          {registryOpen==='network'?<>
            <label>Название<input required maxLength={250} value={networkName} onChange={e=>setNetworkName(e.target.value)}/></label>
            <label>Тип сети<select value={networkKind} onChange={e=>setNetworkKind(e.target.value)}><option value="zone">Зона</option><option value="vlan">VLAN</option><option value="vrf">VRF</option></select></label>
            <label>Описание<textarea value={networkDescription} onChange={e=>setNetworkDescription(e.target.value)}/></label>
            <label>Достоверность<select value={networkVerification} onChange={e=>setNetworkVerification(e.target.value)}><option value="draft">Черновик</option><option value="assumed">Предположение</option><option value="verified">Подтверждено</option></select></label>
          </>:<>
            {!flowEditId&&<label className="reverseFlowOption"><input type="checkbox" checked={multiExchange} onChange={e=>{setMultiExchange(e.target.checked);setCreateReverseFlow(false);if(e.target.checked){setExchangeSources(flowSource?[flowSource]:[]);setExchangeTargets(flowTarget?[flowTarget]:[])}}}/> Несколько источников и получателей</label>}
            {multiExchange&&!flowEditId?<div className="exchangeEndpoints"><p>Выберите участников. Будет создан отдельный направленный поток для каждой пары «источник → получатель».</p>{([['Источники',exchangeSources,setExchangeSources],['Получатели',exchangeTargets,setExchangeTargets]] as const).map(([title,values,setValues])=><fieldset key={title}><legend>{title}</legend>{infra.map(i=><label key={i.id}><input type="checkbox" checked={values.includes(i.id)} onChange={e=>setValues(e.target.checked?[...values,i.id]:values.filter(id=>id!==i.id))}/>{i.name}</label>)}</fieldset>)}</div>:<>
            <label>Источник<select required value={flowSource} onChange={e=>setFlowSource(e.target.value)}><option value="">Выберите компонент</option>{infra.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
            <label>Получатель<select required value={flowTarget} onChange={e=>setFlowTarget(e.target.value)}><option value="">Выберите компонент</option>{infra.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
            <div className="flowDirectionActions"><span>Направление обмена: <strong>{infra.find(i=>i.id===flowSource)?.name||'Источник'} → {infra.find(i=>i.id===flowTarget)?.name||'Получатель'}</strong></span><button type="button" disabled={!flowSource||!flowTarget} onClick={()=>{setRegistryDirty(true);setFlowSource(flowTarget);setFlowTarget(flowSource);if(!flowEditId)setFlowName((infra.find(i=>i.id===flowTarget)?.name||'Источник')+' → '+(infra.find(i=>i.id===flowSource)?.name||'Получатель'))}}>⇄ Поменять направление</button></div>
            {!flowEditId&&!multiExchange&&<label className="reverseFlowOption"><input type="checkbox" checked={createReverseFlow} onChange={e=>setCreateReverseFlow(e.target.checked)}/> Создать также обратный поток (две независимые связи)</label>}
            </>}
            {multiExchange&&!flowEditId&&exchangeSources.length>0&&exchangeTargets.length>0&&<section className="exchangePairOverrides"><h3>Параметры отдельных потоков</h3><p>Поля ниже применяются к каждой связи независимо. Изначально используются общие значения; изменение одного потока не влияет на другие.</p>{exchangeSources.flatMap(source=>exchangeTargets.filter(target=>target!==source).map(target=>{const key=source+'|'+target;const base={protocol:flowProtocol,port:flowPort,security:flowSecurity,data_description:flowData,schedule:flowSchedule,verification:flowVerification};const current=exchangeOverrides[key]||base;const update=(field:keyof typeof base,value:string)=>setExchangeOverrides(prev=>({...prev,[key]:{...(prev[key]||base),[field]:value}}));return <details className="exchangePairCard" key={key}><summary>{infra.find(i=>i.id===source)?.name||source} → {infra.find(i=>i.id===target)?.name||target}{exchangeOverrides[key]?' · настроен':''}</summary><div className="formPair"><label>Протокол<input aria-label={'Протокол '+key} value={current.protocol} onChange={e=>update('protocol',e.target.value)}/></label><label>Порт<input aria-label={'Порт '+key} value={current.port} onChange={e=>update('port',e.target.value)}/></label></div><label>Состав данных<textarea value={current.data_description} onChange={e=>update('data_description',e.target.value)}/></label><label>Защита<select value={current.security} onChange={e=>update('security',e.target.value)}>{['unknown','TLS','mTLS','VPN','private_connector','none'].map(v=><option key={v}>{v}</option>)}</select></label><label>Периодичность<input value={current.schedule} onChange={e=>update('schedule',e.target.value)}/></label><label>Достоверность<select value={current.verification} onChange={e=>update('verification',e.target.value)}><option value="draft">Черновик</option><option value="assumed">Предположение</option><option value="verified">Подтверждено</option></select></label><button type="button" onClick={()=>setExchangeOverrides(prev=>{const next={...prev};delete next[key];return next})}>Вернуть общие значения</button></details>}))}</section>}
            <label>Название<input required value={flowName} onChange={e=>setFlowName(e.target.value)}/></label>
            <label>Состав данных<textarea value={flowData} onChange={e=>setFlowData(e.target.value)}/></label>
            <div className="formPair"><label>Протокол<input value={flowProtocol} onChange={e=>setFlowProtocol(e.target.value)}/></label><label>Порт<input aria-invalid={Boolean(flowPortError(flowPort))} value={flowPort} onChange={e=>setFlowPort(e.target.value)} placeholder="Не указан"/>{flowPortError(flowPort)&&<small role="alert">{flowPortError(flowPort)}</small>}</label></div>
            <label>Защита<select value={flowSecurity} onChange={e=>setFlowSecurity(e.target.value)}>{['unknown','TLS','mTLS','VPN','private_connector','none'].map(v=><option key={v}>{v}</option>)}</select></label>
            <label>Условие запуска и периодичность<input list="flow-start-examples" maxLength={160} value={flowSchedule} onChange={e=>setFlowSchedule(e.target.value)} placeholder="Например, при изменении записи или ежедневно в 02:00 МСК"/></label><datalist id="flow-start-examples">{['Постоянно','По запросу пользователя','При изменении записи','Каждые 5 минут','Ежедневно в 02:00 МСК'].map(rule=><option key={rule} value={rule}/>)}</datalist>
            <label>Достоверность<select value={flowVerification} onChange={e=>setFlowVerification(e.target.value)}><option value="draft">Черновик</option><option value="assumed">Предположение</option><option value="verified">Подтверждено</option></select></label>
          </>}
          {registryError&&<p role="alert" className="kisError">{registryError}</p>}
          {networkDeleteBlockers.length>0&&<div role="region" aria-label="Интерфейсы, препятствующие удалению"><strong>Привязанные интерфейсы</strong>{nics.filter(n=>networkDeleteBlockers.includes(n.id)).map(n=>{const component=infra.find(i=>i.id===n.item_id);return <div key={n.id}><button type="button" onClick={()=>{if(!component||!leaveWorkspace())return;setViewSystem(component.system_id);setComponentView('registry');setLayer('infrastructure');setComponentInspectId(component.id);setComponentInspectTab('network')}}>{component?.name||'Компонент'} · {n.name} – открыть компонент</button></div>})}</div>}
          <div className="registryFormActions">
            <button className="primary" disabled={registryBusy||!tokenReady}>{registryBusy?'Сохранение…':'Сохранить'}</button>
            {(registryOpen==='flow'?Boolean(flowEditId):Boolean(networkEditId))&&<button type="button" className="dangerAction" disabled={registryBusy||!tokenReady} onClick={()=>void deleteRegistryEntry()}>Удалить {registryOpen==='flow'?'поток':'сеть'}</button>}
          </div>
        </form>
      </div>
    </div>}
    {registryOpen==='flow'&&flowClosePending&&<UnsavedFlowDecision
      canSave={tokenReady&&!registryBusy}
      onContinue={()=>setFlowClosePending(false)}
      onDiscard={closeRegistryEditor}
      onSave={()=>{setFlowClosePending(false);registryFormRef.current?.requestSubmit()}}/>}
    {editorOpen&&<div className="editorBackdrop" onClick={closeInfrastructureEditor}>
      <div className="editorDialog" role="dialog" aria-modal="true" aria-label={resourceCreateSystem?'Добавить компонент':'Создание компонента и потока'} onClick={e=>e.stopPropagation()}>
        <div className="dialogHead"><h2>{resourceCreateSystem?'Добавить компонент':'Добавление объектов и потоков'}</h2><button onClick={closeInfrastructureEditor}>Закрыть ×</button></div>
        {!tokenReady&&<p className="hint demoWriteNotice" role="status">Можно попробовать заполнить форму. Изменения нельзя сохранить: это вымышленные данные.</p>}
        {!resourceCreateSystem&&<><p className="hint">Для компонента укажите родительскую информационную систему. Потоки связывают уже созданные компоненты.</p>
        <h3>Новый компонент</h3></>}
        <form className="detailForm" onSubmit={addInfrastructure} data-workspace-draft={Boolean(resourceCreateSystem&&(infraName.trim()||infraDetails.trim()||infraParent||infraKind!=='vm'))}>
          <label>Родительская информационная система <select required disabled={Boolean(resourceCreateSystem)} aria-label="Родительская информационная система" value={infraSystemId} onChange={e=>{setInfraSystemId(e.target.value);setInfraParent('')}}><option value="">Выберите ИС</option>{objects.filter(o=>o.kind==='system').map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <input required placeholder="Имя ВМ / сервиса / API" value={infraName} onChange={e=>setInfraName(e.target.value)}/>
          <select aria-label="Тип компонента" value={infraKind} onChange={e=>setInfraKind(e.target.value)}>
             {Array.from(new Set([
               'vm','service','application','queue','api','database','adapter','container','network_interface','subsystem','other',
               ...cmdbKinds.filter(item=>item.enabled&&item.layer!=='business'&&item.layer!=='application')
                 .map(item=>item.id)
             ])).map(id=><option key={id} value={id}>{cmdbKinds.find(x=>x.id===id)?.label||id} ({id})</option>)}
           </select>
          <select aria-label="Размещение: ВМ или родительский компонент" value={infraParent} onChange={e=>setInfraParent(e.target.value)}><option value="">Без родителя</option>{infra.filter(i=>i.system_id===infraSystemId).map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select>
          <textarea placeholder="Сетевая зона / VLAN / VRF – примечание" value={infraDetails} onChange={e=>setInfraDetails(e.target.value)}/>
          <button className="primary" disabled={infraCreating||!infraSystemId}>{infraCreating?'Сохранение…':'Добавить компонент'}</button>
        </form>
        {!resourceCreateSystem&&<><h3>Новый направленный поток</h3>
        <form className="detailForm" onSubmit={addFlow}>
          <select required value={flowSource} onChange={e=>setFlowSource(e.target.value)}><option value="">Источник</option>{infra.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select>
          <select required value={flowTarget} onChange={e=>setFlowTarget(e.target.value)}><option value="">Получатель</option>{infra.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select>
          <input required placeholder="Название потока" value={flowName} onChange={e=>setFlowName(e.target.value)}/>
          <textarea placeholder="Состав данных" value={flowData} onChange={e=>setFlowData(e.target.value)}/>
          <div className="formPair"><input placeholder="Протокол" value={flowProtocol} onChange={e=>setFlowProtocol(e.target.value)}/><input placeholder="Порт" value={flowPort} onChange={e=>setFlowPort(e.target.value)}/></div>
          <select value={flowSecurity} onChange={e=>setFlowSecurity(e.target.value)}>{['unknown','TLS','mTLS','VPN','private_connector','none'].map(x=><option key={x}>{x}</option>)}</select>
          <select value={flowVerification} onChange={e=>setFlowVerification(e.target.value)}><option value="draft">Черновик</option><option value="assumed">Предположение</option><option value="verified">Подтверждено</option></select>
          <button className="primary">Создать поток</button>
        </form><h3>Сетевой интерфейс компонента</h3><form className="detailForm" onSubmit={addNIC}><select required value={nicItem} onChange={e=>setNicItem(e.target.value)}><option value="">Выберите ВМ / сервис</option>{infra.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select><input required value={nicName} onChange={e=>setNicName(e.target.value)} placeholder="eth0 / eth1"/>{([["zone",nicZone,setNicZone],["vrf",nicVrf,setNicVrf],["vlan",nicVlan,setNicVlan]] as const).map(([type,value,change])=><select key={type} value={value} onChange={e=>change(e.target.value)}><option value="">{type.toUpperCase()} – не задано</option>{segments.filter(s=>s.kind===type).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>)}<button className="primary">Добавить интерфейс</button></form>
        </>}
      </div>
    </div>}
  </div>
}

function BuildVersion() {
 const revision=__BUILD_REVISION__
 const short=revision==='unknown'?'local':revision.slice(0,8)
 return <div className="buildVersion" aria-label="Версия сборки" title={`Frontend: ${revision} · Собрано: ${__BUILD_TIME__}`}>
  Сборка <code>{short}</code>
 </div>
}

async function startApp(){
  // Only the server can enable anonymous editing. Failure keeps the demo/login flow.
  try{
    const response=await fetch('/api/auth/mode',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(5000)})
    if(response.ok){
      const mode=await response.json()
      openAccess=mode.open_access===true
      if(openAccess)saveAccessToken('')
    }
  }catch{/* Old or unavailable backend: keep password login. */}
  createRoot(document.getElementById('root')!).render(<React.StrictMode><App /><BuildVersion /></React.StrictMode>)
}
void startApp()
