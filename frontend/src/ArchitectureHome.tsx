import {BusinessAreaFilter,processInBusinessAreas} from './BusinessAreaFilter'
import React, {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {architectureIcon,DiagramNodeLabel,diagramCardStyle} from './DiagramVisual'
import {OverviewFlowEdge, type OverviewFlow} from './OverviewFlowEdge'
import type {DependencyDirection,OverviewMode} from './workspaceRoutes'
import {FlowSequence} from './FlowSequence'
import type {Connection, Edge} from '@xyflow/react'
import {logoFromAttributes} from './SystemLogo'
export {architectureIcon} from './DiagramVisual'
import {ReactFlow,Background,Controls,MarkerType,Position,type NodeChange} from '@xyflow/react'
import './overviewMobile.css'
import {Pencil, Save, X} from 'lucide-react'
import {PerspectiveSelect,perspectiveCaption,type Perspective,type PerspectiveAccess,type PerspectiveFacts,type FactAvailability} from './ArchitecturePerspectives'
import {logicalDependencyPaths} from './logicalDependencyPaths'
import {editableLogicalRelation,LogicalRelationEditor,type LogicalRelation,type LogicalRelationInput} from './LogicalRelationEditor'

type System={id:string;name:string;kind:string;attributes?:Record<string,unknown>}
type Component={id:string;system_id:string;name:string;kind:string;details:Record<string,unknown>}
type Flow=OverviewFlow & {source_id:string;target_id:string}
type Process={id:string;name:string;category_id?:string}
type Category={id:string;name:string}
type OverlayGroup={id:string;name:string;type:'business';members:Set<string>}
type LayerRegion={group_key:string;revision:number;x:number;y:number;width:number;height:number;color:string;opacity:number;members:string[]}
type LayerDraft=Omit<LayerRegion,'group_key'|'revision'>
// Supply initial handle geometry as well as dimensions while React Flow measures cards.
const systemHandles = [
 {type:'source' as const, position:Position.Right, x:245, y:43, width:1, height:1},
 {type:'target' as const, position:Position.Left, x:0, y:43, width:1, height:1},
]
const homeEdgeTypes={overviewFlow:OverviewFlowEdge}
type Link={process_id:string;system_id:string}
type Network={id:string;name:string;kind:string}
type Interface={item_id:string;zone_id:string|null;vlan_id:string|null;vrf_id:string|null}

import {AutoFit,Disclosure} from './WorkspaceUI'
import {overviewGridColumns,overviewGridPositions,flowCountLabel} from './graphLayout'

const dependencyDirections = [
 ['all','Все связи'],
 ['upstream','От чего зависит'],
 ['downstream','Что зависит от неё'],
] as const

const dependencyEmptyMessages: Record<DependencyDirection,string> = {
 all:'Для выбранной ИС нет зарегистрированных логических связей.',
 upstream:'Для выбранной ИС не указано, от каких систем она зависит.',
 downstream:'Для выбранной ИС не указано, какие системы от неё зависят.',
}

const logicalRelationLabels: Record<string,string> = {
 data_flow:'Заявленный обмен (устар.)',
 integrates_with:'Интеграция',
 depends_on:'Зависит от',
}

type LogicalMap = {
 register: boolean
 onRegisterChange: (register:boolean)=>void
 direction: DependencyDirection
 onDirectionChange: (direction:DependencyDirection)=>void
 relations: LogicalRelation[]
 saveRelation?: (draft:LogicalRelationInput,id?:string)=>Promise<void>
 positions: Record<string,{x:number;y:number}>
 controls: React.ReactNode
 editing: boolean
 toggleEdit: ()=>void
 move: (id:string, point:{x:number;y:number}, startingPositions?:LogicalMap['positions'])=>void
 onConnect: (connection:Connection)=>void
}
export default function ArchitectureHome({perspective,perspectiveAccess,perspectiveFacts,perspectiveAvailability,onPerspectiveChange,scopeControls,editAction,flowSystemId,onFlowSystemChange,selectedAreaIds,setSelectedAreaIds,onNavigationLockChange,onOpenFlow,mode,logical,systems,components,flows,processes,categories,links,onOpenProcess,onOpenSystem,onCloseSystem,inspectorOpen,onOpenComponent,focusSystemId='',request,canEditLayers=false,canEditFlows=false}:{perspective:Perspective;perspectiveAccess:PerspectiveAccess;perspectiveFacts:PerspectiveFacts;perspectiveAvailability:FactAvailability;onPerspectiveChange:(view:Perspective)=>void;scopeControls:React.ReactNode;editAction:React.ReactNode;flowSystemId:string;onFlowSystemChange:(id:string)=>void;selectedAreaIds:string[];setSelectedAreaIds:React.Dispatch<React.SetStateAction<string[]>>;onNavigationLockChange:(locked:boolean)=>void;onOpenFlow:(id:string)=>void;mode:OverviewMode;logical:LogicalMap;systems:System[];components:Component[];flows:Flow[];processes:Process[];categories:Category[];links:Link[];networks:Network[];interfaces:Interface[];onOpenProcess?:(id:string)=>void;onOpenSystem:(id:string)=>void;onCloseSystem:()=>void;inspectorOpen:boolean;onOpenComponent:(id:string)=>void;onOpenNetworks:()=>void;focusSystemId?:string;request?:<T>(url:string,init?:RequestInit)=>Promise<T>;canEditLayers?:boolean;canEditFlows?:boolean}){
 const [layers,setLayers]=useState({systems:true,components:false,flows:false,business:false})
 const sequence=mode==='sequence'
 const activePerspective=perspectiveAccess[perspective]?perspective:'overview'
 const mapMode=sequence?'flows':mode
 const logicalMode=mapMode==='logical'
 const [fitRequest,setFitRequest]=useState(0)
 // Keep the chosen view across reloads in this tab; a new tab starts with the readable grid.
 const [manualLayout,setManualLayout]=useState(()=>{
  try{return sessionStorage.getItem('architecture-hub:logical-layout')==='manual'}catch{return false}
 })
 function chooseManualLayout(manual:boolean){
  setManualLayout(manual)
  try{
   if(manual)sessionStorage.setItem('architecture-hub:logical-layout','manual')
   else sessionStorage.removeItem('architecture-hub:logical-layout')
  }catch{/* The current view still works if browser storage is unavailable. */}
 }
 const editingSystems=logicalMode&&logical.editing&&canEditLayers
 const showLogicalRegister=logicalMode&&logical.register&&!editingSystems
 const [showChains,setShowChains]=useState(false)
 const [relationEditor,setRelationEditor]=useState<{relation?:LogicalRelation}|null>(null)
 const [membersOnly,setMembersOnly]=useState(false)
 const [editingAreaId,setEditingAreaId]=useState('')
 const [savedRegions,setSavedRegions]=useState<Record<string,LayerRegion>>({})
 const [layerDrafts,setLayerDrafts]=useState<Record<string,LayerDraft>>({})
 const [editingLayers,setEditingLayers]=useState(false)
 useEffect(()=>{
   onNavigationLockChange(editingLayers||editingSystems)
   return ()=>onNavigationLockChange(false)
 },[editingLayers,editingSystems,onNavigationLockChange])
 const [layerBusy,setLayerBusy]=useState(false)
 const [layerError,setLayerError]=useState('')
 const [layerConflict,setLayerConflict]=useState(false)
 const [layerApiReady,setLayerApiReady]=useState(false)
 useEffect(()=>{
  if(!request){setSavedRegions({});setLayerDrafts({});setEditingLayers(false);setLayerApiReady(false);return}
  setLayerApiReady(false)
  let cancelled=false
  void request<LayerRegion[]>('/api/diagrams/layer-regions').then(rows=>{
   if(!cancelled){setSavedRegions(Object.fromEntries(rows.map(row=>[row.group_key,row])));setLayerApiReady(true);setLayerError('')}
  }).catch(err=>{if(!cancelled)setLayerError((err as Error).message)})
  return()=>{cancelled=true}
 },[request])
 const updateDraft=(id:string,update:Partial<LayerDraft>,base:LayerDraft)=>{
  setLayerDrafts(old=>({...old,[id]:{...(old[id]||base),...update}}))
 }
 const cancelLayerChanges=()=>{setLayerDrafts({});setEditingLayers(false);setLayerError('');setLayerConflict(false)}
 const reloadLayerRegions=async()=>{
  if(!request)return
  setLayerBusy(true)
  try{
   const rows=await request<LayerRegion[]>('/api/diagrams/layer-regions')
   setSavedRegions(Object.fromEntries(rows.map(row=>[row.group_key,row])))
   setLayerDrafts({})
   setEditingLayers(false);setLayerError('');setLayerConflict(false)
  }catch(err){setLayerError((err as Error).message)}
  finally{setLayerBusy(false)}
 }
 const saveLayerChanges=async()=>{
  if(!request||!canEditLayers||!Object.keys(layerDrafts).length)return
  setLayerBusy(true);setLayerError('');setLayerConflict(false)
  try{
   // All-or-nothing: either every region is saved against its last observed
   // revision, or the editor keeps the complete local draft on HTTP 409.
   const regions=Object.entries(layerDrafts).map(([key,payload])=>({
    ...payload,members:payload.members.filter(id=>eligibleIds.has(id)),group_key:key,expected_revision:savedRegions[key]?.revision??null
   }))
   const updated=await request<LayerRegion[]>('/api/diagrams/layer-regions',{
    method:'PUT',body:JSON.stringify({regions})
   })
   setSavedRegions(old=>({...old,...Object.fromEntries(updated.map(row=>[row.group_key,row]))}))
   setSelectedAreaIds(ids=>[...new Set([...ids,...Object.keys(layerDrafts)])]);setLayerDrafts({});setEditingLayers(false)
  }catch(err){
   const message=(err as Error).message
   setLayerError(message)
   setLayerConflict(/409|изменен|изменёна|изменена|конкурентн/i.test(message))
  }finally{setLayerBusy(false)}
 }
 const [overlayColors]=useState<Record<string,string>>(()=>{
  try{const value=JSON.parse(localStorage.getItem('architecture-hub-layer-colors-v1')||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return {}}
 })
 
 const [businessPair,setBusinessPair]=useState('')
 const [processMenu,setProcessMenu]=useState('')
 const [openFlowPair,setOpenFlowPair]=useState('')
 const [searchInput,setQuery]=useState('')
 const mapSearchRef=useRef<HTMLInputElement>(null)
 const query=searchInput.trim().toLocaleLowerCase('ru-RU')
 const focus=flowSystemId
 const setFocus=onFlowSystemChange
 const [selectedSystem,setSelectedSystem]=useState('')
 const validFocusSystemId=systems.some(system=>system.id===focusSystemId)?focusSystemId:''
 useEffect(()=>{
  if(validFocusSystemId)setSelectedSystem(validFocusSystemId)
  else setSelectedSystem(previous=>previous&&systems.some(system=>system.id===previous)?previous:'')
 },[validFocusSystemId,systems])
 const previousInspectorOpen=useRef(inspectorOpen)
 useEffect(()=>{
   if(previousInspectorOpen.current&&!inspectorOpen)setSelectedSystem('')
   previousInspectorOpen.current=inspectorOpen
 },[inspectorOpen])
 const [environment,setEnvironment]=useState('all')
 const systemByComponent=useMemo(()=>new Map(components.map(c=>[c.id,c.system_id])),[components])
 const matchesBySystem=useMemo(()=>{
   const matches=new Map<string,Component[]>()
   if(query)for(const component of components){
     const name=component.name.toLocaleLowerCase('ru-RU')
     if(!name.includes(query))continue
     const list=matches.get(component.system_id)
     if(list&&name===query)list.unshift(component)
     else if(list)list.push(component)
     else matches.set(component.system_id,[component])
   }
   return matches
 },[components,query])
 const baseFilteredSystems=systems.filter(s=>(!query||s.name.toLocaleLowerCase('ru-RU').includes(query)||matchesBySystem.has(s.id))&&(!focus||logicalMode||focus===s.id)&& (environment==='all'||components.some(c=>c.system_id===s.id&&String(c.details.environment||'').toLowerCase()===environment)))
 const visibleIds=new Set(baseFilteredSystems.map(s=>s.id))
 const knownSystemIds=new Set(systems.map(s=>s.id))
 const exchanges=flows.flatMap(flow=>{
   const source=systemByComponent.get(flow.source_id),target=systemByComponent.get(flow.target_id)
   return source&&target&&knownSystemIds.has(source)&&knownSystemIds.has(target)?[{source,target,flow}]:[]
 })
 const visibleExchanges=exchanges.filter(row=>visibleIds.has(row.source)||visibleIds.has(row.target))
 const crossFlows=visibleExchanges.filter(row=>row.source!==row.target)
 const neighborIds=new Set(crossFlows.flatMap(row=>[row.source,row.target]))
 const focusProcesses = new Set(links.filter(link=>link.system_id===focus).map(link=>link.process_id))
 const businessNeighbors = new Set(links.filter(link=>focusProcesses.has(link.process_id)).map(link=>link.system_id))
 const logicalFocus=logicalMode&&knownSystemIds.has(focus)
 // Layout editing must use the same dependency scope as the visible map.
 const dependencyDirection=logicalFocus?logical.direction:'all'
 const directRelations=logical.relations.filter(relation=>{
   if(!logicalFocus)return true
   if(dependencyDirection==='all')return relation.source_id===focus||relation.target_id===focus
   if(relation.kind!=='depends_on')return false
   return dependencyDirection==='upstream'?relation.source_id===focus:relation.target_id===focus
 })
 const chainsActive=logicalFocus&&showChains
 const dependencyPaths=useMemo(()=>{
   if(!chainsActive)return []
   const links=logical.relations.filter(r=>knownSystemIds.has(r.source_id)&&knownSystemIds.has(r.target_id))
   return (['upstream','downstream'] as const).filter(dir=>dependencyDirection==='all'||dependencyDirection===dir)
    .flatMap(dir=>logicalDependencyPaths(links,focus,dir).map(path=>({...path,direction:dir})))
 },[chainsActive,logical.relations,systems,focus,dependencyDirection])
 const filteredPaths=dependencyPaths.filter(path=>visibleIds.has(path.nodes[path.nodes.length-1]))
 const chainEdgeIds=new Set(filteredPaths.flatMap(path=>path.edges))
 const directRelationIds=new Set(directRelations.map(r=>r.id))
 const scopedLogicalRelations=logicalFocus
   ? logical.relations.filter(r=>chainEdgeIds.has(r.id)||(directRelationIds.has(r.id)&&visibleIds.has(r.source_id===focus?r.target_id:r.source_id)))
   : directRelations
 const logicalNeighbors=new Set(scopedLogicalRelations.flatMap(relation=>[relation.source_id,relation.target_id]))
 const filteredSystems=logicalFocus?baseFilteredSystems.filter(s=>s.id===focus||logicalNeighbors.has(s.id)):baseFilteredSystems
 const mapSystems = logicalFocus
   ? systems.filter(system=>system.id===focus||logicalNeighbors.has(system.id))
   : mapMode==='flows' ? systems.filter(s=>visibleIds.has(s.id)||neighborIds.has(s.id))
   : mapMode==='business' && visibleIds.has(focus) ? systems.filter(s=>businessNeighbors.has(s.id)||s.id===focus) : filteredSystems
 const mappedIds = new Set(mapSystems.map(s=>s.id))
 const groupedFlows=new Map<string,Flow[]>()
 for(const {source,target,flow} of crossFlows){
   const key=source+'|'+target
   const group=groupedFlows.get(key)
   if(group)group.push(flow)
   else groupedFlows.set(key,[flow])
 }
 const flowCounts=new Map(Array.from(groupedFlows,([key,group])=>[key,group.length]))
 // Systems participating in the same business process are associated, not
 // necessarily connected by a technical data flow. Keep those semantics separate.
 const processSystems=new Map<string,Set<string>>()
 for(const link of links)if(mappedIds.has(link.system_id)){
   const members=processSystems.get(link.process_id)||new Set<string>()
   members.add(link.system_id);processSystems.set(link.process_id,members)
 }
 const pairProcesses=new Map<string,Process[]>()
 for(const process of processes){
   if(!processInBusinessAreas(process,selectedAreaIds))continue
   const members=processSystems.get(process.id)
   if(!members)continue
   const ids=[...members].sort()
   for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++){
     const key=ids[i]+'|'+ids[j]
     const group=pairProcesses.get(key)
     if(group)group.push(process)
     else pairProcesses.set(key,[process])
   }
 }
 const overlayGroups:OverlayGroup[]=[]
 for(const cat of categories){
   const ids=new Set(processes.filter(p=>p.category_id===cat.id).map(p=>p.id))
   const members=new Set(links.filter(l=>ids.has(l.process_id)&&knownSystemIds.has(l.system_id)).map(l=>l.system_id))
   overlayGroups.push({id:'business:'+cat.id,name:cat.name,type:'business',members})
 }
 // Processes without a known category retain their own visual group.
 for(const process of processes.filter(p=>!p.category_id||!categories.some(c=>c.id===p.category_id))){
   const members=new Set(links.filter(l=>l.process_id===process.id&&knownSystemIds.has(l.system_id)).map(l=>l.system_id))
   if(members.size||savedRegions['business:process:'+process.id])overlayGroups.push({id:'business:process:'+process.id,name:process.name,type:'business',members})
 }
 const palette=['#a78bfa','#f59e0b','#10b981','#60a5fa','#f472b6','#22d3ee','#f97316','#84cc16']
 const groupColor=(group:OverlayGroup)=>layerDrafts[group.id]?.color||savedRegions[group.id]?.color||overlayColors[group.id]||palette[Math.max(0,overlayGroups.findIndex(item=>item.id===group.id))%palette.length]
 const eligibleSystems=systems.filter(system=>system.kind==='system')
 const eligibleIds=new Set(eligibleSystems.map(system=>system.id))
 const membersFor=(group:OverlayGroup)=>(layerDrafts[group.id]?.members||savedRegions[group.id]?.members||[...group.members]).filter(id=>eligibleIds.has(id))
 const selectedAreas=overlayGroups.filter(group=>selectedAreaIds.includes(group.id))
 const editingArea=overlayGroups.find(group=>group.id===editingAreaId)
 const displayAreas=logicalMode||sequence?[]:editingLayers&&editingArea?[editingArea]:selectedAreas
 const areaLabels=new Map<string,OverlayGroup[]>()
 for(const group of displayAreas){
   for(const systemId of membersFor(group)){
     const labels=areaLabels.get(systemId)||[]
     labels.push(group)
     areaLabels.set(systemId,labels)
   }
 }
 const canSelectSystem=(id:string)=>editingLayers||displayAreas.length===0||areaLabels.has(id)
 const invalidSelection=Boolean(selectedSystem&&!canSelectSystem(selectedSystem))
 const invalidFocus=Boolean(focus&&!canSelectSystem(focus))
 useEffect(()=>{
   if(invalidFocus)setFocus('')
   if(invalidSelection){
     setSelectedSystem('')
     onCloseSystem()
   }
 },[invalidSelection,invalidFocus,onCloseSystem])
 function selectSystem(id:string){
   if(!canSelectSystem(id))return
   setSelectedSystem(id)
   onOpenSystem(id)
 }
 function changeArea(group:OverlayGroup,changes:Partial<LayerDraft>){
   // Older installations also store rectangle geometry. Preserve it on membership edits.
   const base=layerDrafts[group.id]||savedRegions[group.id]||{
     x:0,y:0,width:340,height:190,color:groupColor(group),opacity:0.22,members:membersFor(group)
   }
   updateDraft(group.id,changes,base)
 }
 const compactAreas=membersOnly&&displayAreas.length>0&&!editingLayers
 const shownSystems=compactAreas?mapSystems.filter(system=>areaLabels.has(system.id)):mapSystems
 const shownIds=new Set(shownSystems.map(system=>system.id))
 const [fittedScope,setFittedScope]=useState<string|null>(null)
 const fitScope=JSON.stringify([mode,dependencyDirection,...shownIds,selectedSystem])
 // Preserve a deliberate viewport through late card/panel measurements. New
 // scopes and the explicit Fit control still start with an automatic fit.
 const manualViewportScope=useRef<string|null>(null)
 const autoFitScope=JSON.stringify([fitScope,fitRequest,mapMode,chainsActive,manualLayout,inspectorOpen])
 const pauseAutoFit=useCallback(()=>{manualViewportScope.current=autoFitScope},[autoFitScope])
 const isFitPaused=useCallback(()=>manualViewportScope.current===autoFitScope,[autoFitScope])
 const graphRef=useRef<HTMLDivElement>(null)
 const [pane,setPane]=useState({width:0,height:0})
 useLayoutEffect(()=>{
   const graph=graphRef.current
   if(!graph)return
   const measure=()=>{
     const width=graph.clientWidth
     // Keep the same grid when selecting areas adds a process toolbar.
     const context=graph.closest('.homeMap')?.querySelector('.overviewProcessContext')
     const height=graph.clientHeight+(context?.getBoundingClientRect().height??0)
     if(width&&height)setPane(previous=>previous.width===width&&previous.height===height?previous:{width,height})
   }
   measure()
   const observer=new ResizeObserver(measure)
   observer.observe(graph)
   return ()=>observer.disconnect()
 },[sequence,layers.systems,showLogicalRegister])
 const columns=overviewGridColumns(shownIds.size,pane.width,pane.height)
 const gridPositions=overviewGridPositions([...shownIds],340,190,columns)
 const shownPositions=logicalMode&&manualLayout?{...gridPositions,...logical.positions}:gridPositions
 const componentNodes=layers.components?components.filter(c=>visibleIds.has(c.system_id)).flatMap(c=>{
   const group=components.filter(item=>item.system_id===c.system_id)
   const index=group.findIndex(item=>item.id===c.id)
   const parent=shownPositions[c.system_id]
   return parent?[{id:'component:'+c.id,position:{x:parent.x+(index%2)*144,y:parent.y+100+Math.floor(index/2)*43},
     data:{label:<span title={c.name}>{architectureIcon(c.kind)} {c.name}</span>},style:{width:136,fontSize:11,padding:'7px',borderRadius:6,border:'1px solid #cbd5e1',background:'#fff',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' as const},selectable:true,draggable:false,zIndex:20}]:[]
 }):[]

 const nodes=shownSystems.map(s=>({id:s.id,draggable:editingSystems,initialWidth:245,initialHeight:86,handles:systemHandles,sourcePosition:Position.Right,targetPosition:Position.Left,position:shownPositions[s.id],data:{label:<DiagramNodeLabel name={s.name} kind={s.kind} logo={logoFromAttributes(s.attributes)} subtitle={activePerspective==='overview'?components.filter(c=>c.system_id===s.id).length+' компонентов · '+links.filter(l=>l.system_id===s.id).length+' бизнес-связей':perspectiveCaption(perspectiveFacts.get(s.id),activePerspective,perspectiveAvailability)}>
   {areaLabels.has(s.id)&&<><span className="systemAreaStripes" aria-hidden="true">
     {areaLabels.get(s.id)!.map(group=><span key={group.id} style={{backgroundColor:groupColor(group)}}/>)}
   </span><span className="systemAreaLabels">{areaLabels.get(s.id)!.map(group=><span key={group.id} className="systemAreaLabel" title={group.name} role="img" aria-label={group.name}><i aria-hidden="true" style={{backgroundColor:groupColor(group)}}/><span className="areaNameAccessible">{group.name}</span></span>)}</span></>}
   </DiagramNodeLabel>},style:diagramCardStyle()}))
 const selectedSystemInfo=shownSystems.find(s=>s.id===selectedSystem)
 const selectedNeighbors=new Set<string>([selectedSystem])
 for(const f of crossFlows)if(f.source===selectedSystem||f.target===selectedSystem){selectedNeighbors.add(f.source);selectedNeighbors.add(f.target)}
 if(mapMode==='business'){
   selectedNeighbors.clear()
   selectedNeighbors.add(selectedSystem)
   for(const members of processSystems.values()) if(members.has(selectedSystem)) for(const id of members) selectedNeighbors.add(id)
 }
 const selectedComponents=components.filter(c=>c.system_id===selectedSystem)
 const selectedFlowCount=crossFlows.filter(f=>f.source===selectedSystem||f.target===selectedSystem).length
 const contextSystem = filteredSystems.find(s=>s.id===focus) || selectedSystemInfo
 const contextProcesses = processes.filter(process =>
   processInBusinessAreas(process,selectedAreaIds) &&
   (!contextSystem || links.some(link=>link.process_id===process.id && link.system_id===contextSystem.id))
 )
 const highlightedNodes=nodes.map(node=>{
   const memberships=areaLabels.get(node.id)
   const outside=displayAreas.length>0&&!memberships
   const allowed=canSelectSystem(node.id)
   const selected=allowed&&selectedSystem===node.id
   return {...node,selectable:allowed,focusable:allowed,domAttributes:{'aria-disabled':!allowed},zIndex:memberships||selected?12:10,style:{
     ...node.style,
     ...(!allowed&&{cursor:'default'}),
     ...(memberships&&{
       background:'#ededed',
       borderColor:'#888',
       boxShadow:'0 0 0 1px #888'
     }),
     ...(selected&&{borderColor:'var(--hub-accent)',outline:'2px solid var(--hub-accent)',outlineOffset:3}),
     opacity:outside&&!selected?0.35:!logicalMode&&!displayAreas.length&&selectedSystem&&!selectedNeighbors.has(node.id)?0.28:1
   }}
 })
 const canvasNodes=[...highlightedNodes,...componentNodes]
 function selectBusinessPair(key:string){
   if(!key.split('|').every(canSelectSystem))return
   const group=pairProcesses.get(key)
   if(!group?.length||!onOpenProcess)return
   setBusinessPair(key)
   if(group.length===1){setProcessMenu('');onOpenProcess(group[0].id)}
   else setProcessMenu(previous=>previous===key?'':key)
 }
 const businessCounts=new Map(Array.from(pairProcesses,([key,group])=>[key,group.length]))
 const systemNames=new Map(shownSystems.map(system=>[system.id,system.name]))
 const connectionCounts=mapMode==='business'?businessCounts:flowCounts
 const edges:Edge[]=[...connectionCounts].filter(([key])=>!compactAreas||key.split('|').every(id=>shownIds.has(id))).map(([key,count])=>{
   const [source,target]=key.split('|')
   const related=(selectedSystem&&(source===selectedSystem||target===selectedSystem))||(mapMode==='flows'?openFlowPair===key:businessPair===key)
   const outsideArea=displayAreas.length>0&&(!areaLabels.has(source)||!areaLabels.has(target))
   const muted=outsideArea||Boolean(selectedSystem&&!related)
   const color=mapMode==='business'?'#79738c':'#69707e'
   const clickableProcess=mapMode==='business'&&!!onOpenProcess
   return {id:mapMode+':'+key,source,target,type:mapMode==='flows'||clickableProcess?'overviewFlow':'smoothstep',label:mapMode==='business'&&!outsideArea&&!clickableProcess?count+' БП':undefined,
     data:clickableProcess?{flows:[],label:count+' БП · '+(systemNames.get(source)||source)+' ↔ '+(systemNames.get(target)||target),processes:pairProcesses.get(key),hideControl:outsideArea,selected:businessPair===key,open:processMenu===key,toggle:()=>selectBusinessPair(key),close:()=>setProcessMenu(''),openProcess:(id:string)=>{setProcessMenu('');onOpenProcess?.(id)}}:{openFlow:onOpenFlow,muted:outsideArea,flows:groupedFlows.get(key)||[],open:openFlowPair===key&&!outsideArea,toggle:()=>setOpenFlowPair(old=>old===key?'':key),close:()=>setOpenFlowPair('')},
     ...(mapMode==='flows'?{markerEnd:{type:MarkerType.ArrowClosed,width:13,height:13,color}}:{}),
     style:{stroke:related?'var(--hub-accent)':color,strokeWidth:related?2.5:1.4,strokeDasharray:mapMode==='business'?'5 5':undefined,opacity:muted?0.18:1}}
 })
 const logicalStroke='#69707e'
 const visibleLogicalRelations=logicalMode?scopedLogicalRelations.filter(r=>mappedIds.has(r.source_id)&&mappedIds.has(r.target_id)):[]
 const logicalEdges:Edge[]=showLogicalRegister?[]:visibleLogicalRelations.map(r=>({
   id:r.id,source:r.source_id,target:r.target_id,type:'smoothstep',
   label:logicalRelationLabels[r.kind]||r.kind,
   ...(r.kind==='depends_on'?{markerEnd:{type:MarkerType.ArrowClosed,width:13,height:13,color:logicalStroke}}:{}),
   style:{stroke:logicalStroke,strokeWidth:1.4}
 }))

 const environments=[...new Set(components.map(c=>String(c.details.environment||'').toLowerCase()).filter(Boolean))].sort()
 const areaFilters=!logicalMode&&!sequence&&<div className={mode==='flows'?'flowMapAreaFilters':'homeLayerToolbar'} role="group" aria-label="Бизнес-области">
 <BusinessAreaFilter areas={overlayGroups.map(group=>({...group,color:groupColor(group)}))}
   selected={selectedAreaIds} onChange={setSelectedAreaIds} disabled={editingLayers}/>
 {selectedAreas.length>0&&!editingLayers&&<label><input type="checkbox" checked={membersOnly} onChange={event=>setMembersOnly(event.target.checked)}/> Только участники</label>}
 {canEditLayers&&layerApiReady&&!editingLayers&&overlayGroups.length>0&&<button type="button" aria-label="Изменить состав бизнес-областей" onClick={()=>{
   setEditingAreaId(selectedAreas[0]?.id||overlayGroups[0].id);setEditingLayers(true);setLayerError('')
 }}>Изменить состав</button>}
 {layerError&&!editingLayers&&<p role="alert">{layerError}</p>}
 <button type="button" className="overviewReset" disabled={!query&&environment==='all'&&!focus&&!selectedSystem&&!openFlowPair&&!selectedAreaIds.length&&!membersOnly&&layers.systems} onClick={()=>{
   setQuery('');setEnvironment('all');setFocus('');setSelectedSystem('');onCloseSystem()
   setOpenFlowPair('');setSelectedAreaIds([]);setMembersOnly(false)
   setLayers({systems:true,components:false,flows:false,business:false})
 }}>Сбросить фильтры</button>
 </div>
 const toolbarControls=<>
 {scopeControls}
 {logicalMode&&<div className="logicalRelationSwitch" role="group" aria-label="Представление логических связей">
   <button type="button" aria-pressed={!showLogicalRegister} onClick={()=>logical.onRegisterChange(false)}>Схема</button>
   <button type="button" aria-pressed={showLogicalRegister} disabled={editingSystems} onClick={()=>logical.onRegisterChange(true)}>Реестр</button>
 </div>}
 {logicalFocus&&<div className="logicalRelationSwitch" role="group" aria-label="Направление зависимостей">
   {dependencyDirections.map(([direction,label])=><button key={direction} type="button" aria-pressed={dependencyDirection===direction} disabled={editingSystems}
     onClick={()=>logical.onDirectionChange(direction)}>{label}</button>)}
 </div>}
 <div className="homeMapTools"><input ref={mapSearchRef} aria-label="Поиск на карте" value={searchInput} onChange={e=>setQuery(e.target.value)} placeholder="ИС, ВМ или компонент…"/><Disclosure label={mode==='flows'&&selectedAreas.length?'Фильтры и слои · '+selectedAreas.length:'Фильтры и слои'}><select aria-label="Контур карты" value={environment} onChange={e=>setEnvironment(e.target.value)}><option value="all">Все контуры</option>{environments.map(e=><option key={e} value={e}>{e}</option>)}</select>
 {!showLogicalRegister&&<PerspectiveSelect value={activePerspective} access={perspectiveAccess} onChange={onPerspectiveChange} disabled={editingLayers||editingSystems}/>}
  {!sequence&&!showLogicalRegister&&<details className="homeMapLayersDisclosure"><summary>Слои карты <span aria-hidden="true">▾</span></summary><div className="homeMapLayers" aria-label="Слои карты">{([['systems','Информационные системы']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={layers[key]} onChange={e=>setLayers(old=>({...old,[key]:e.target.checked}))}/>{label}</label>)}</div></details>}{mode==='flows'&&areaFilters}</Disclosure></div>
  {logicalFocus&&<label className="logicalRelationDepth"><input type="checkbox" checked={showChains} disabled={editingSystems} onChange={event=>setShowChains(event.target.checked)}/> Включить цепочки зависимостей</label>}
 {editAction}
 {showLogicalRegister&&logical.saveRelation&&<button type="button" className="primary" onClick={()=>setRelationEditor({})}>Создать связь</button>}
  {logicalMode&&!showLogicalRegister&&<div className="relationLayoutTools" role="group" aria-label="Раскладка логических связей">{logical.controls}
    {Object.keys(logical.positions).length>0&&<label><input type="checkbox" disabled={editingSystems} checked={manualLayout} onChange={event=>chooseManualLayout(event.target.checked)}/> Ручная раскладка</label>}
    {canEditLayers&&<button type="button" aria-pressed={editingSystems} onClick={logical.toggleEdit}>{editingSystems?'Завершить редактирование':'Редактировать схему'}</button>}
  </div>}
  {mode!=='flows'&&areaFilters}
 </>
 const searchMatches=query?filteredSystems.filter(system=>!compactAreas||canSelectSystem(system.id)):[]
 const searchResults=query&&<div className="homeMapSearchMatches" role="region" aria-label="Результаты поиска по архитектуре">
    <div className="homeMapSearchHeader">
      <strong role="status">{searchMatches.length?'Найденные ИС: '+searchMatches.length:'В текущем представлении совпадений нет.'}</strong>
      <button type="button" onClick={()=>{setQuery('');mapSearchRef.current?.focus()}}>Очистить поиск</button>
    </div>
    {searchMatches.slice(0,12).map(system=>{
      const matches=matchesBySystem.get(system.id)||[]
      const available=canSelectSystem(system.id)
      return <div key={system.id} className="homeMapSearchMatch">
        <div className="homeMapSearchIdentity">
          <strong>{system.name}</strong>
          {!available&&<small>Вне выбранных бизнес-областей</small>}
          {matches.slice(0,3).map(component=><small key={component.id}>Совпадение: {component.kind==='vm'?'ВМ':'компонент'} {component.name}</small>)}
          {matches.length>3&&<small>Ещё совпадений в этой ИС: {matches.length-3}</small>}
        </div>
        <button type="button" disabled={!available} onClick={()=>selectSystem(system.id)} aria-label={`Открыть паспорт ИС из поиска: ${system.name}`}>Открыть паспорт ИС</button>
      </div>
    })}
    {searchMatches.length>12&&<small>Показаны первые 12 систем. Уточните запрос.</small>}
  </div>
 return <section className="homeMap" aria-label="Главная карта архитектуры">
  {!sequence&&<div className="relationToolbar" role="group" aria-label="Инструменты потоков и связей">{toolbarControls}</div>}
 {!logicalMode&&!sequence&&!editingLayers&&selectedAreas.length>0&&!mapSystems.some(system=>areaLabels.has(system.id))&&<p role="status">Среди показанных систем нет участников выбранных областей.</p>}
  {!sequence&&!logicalMode&&!editingLayers&&onOpenProcess&&(selectedAreas.length>0||contextSystem)&&
    <section className="overviewProcessContext" aria-label="Связанные бизнес-процессы">
      <strong>{selectedAreas.length?'Процессы выбранных областей':'Процессы ИС'}{contextSystem?' · '+contextSystem.name:''}</strong>
      {contextProcesses.map(p=><button type="button" key={p.id} onClick={()=>onOpenProcess(p.id)}>{p.name}</button>)}
      {!contextProcesses.length&&<span>{contextSystem?'Для этой ИС связи с процессами не указаны.':'В области пока нет процессов.'}</span>}
    </section>}
  {(logicalFocus||showLogicalRegister)&&visibleLogicalRelations.length===0&&<p role="status" className="logicalRelationEmpty">
    {logicalFocus&&!query&&environment==='all'?dependencyEmptyMessages[dependencyDirection]:'По текущим фильтрам логических связей нет.'}
  </p>}
  {!sequence&&searchResults}
  {chainsActive&&<details className="logicalDependencyPaths">
    <summary>Косвенные зависимости ({filteredPaths.filter(path=>path.edges.length>1).length})</summary>
    {filteredPaths.every(path=>path.edges.length<2)&&<p>По текущим фильтрам косвенных зависимостей нет.</p>}
    {filteredPaths.filter(path=>path.edges.length>1).map(path=><details key={path.direction+':'+path.nodes[path.nodes.length-1]}>
      <summary>{systemNames.get(path.nodes[path.nodes.length-1])} · {path.direction==='upstream'?'от неё зависит выбранная ИС':'зависит от выбранной ИС'}</summary>
      <p>{(path.direction==='upstream'?path.nodes:[...path.nodes].reverse()).map(id=>systemNames.get(id)).join(' → ')}</p>
      <small>Стрелка означает «зависит от».</small>
    </details>)}
  </details>}
  {sequence&&<FlowSequence toolbarControls={toolbarControls} searchResults={searchResults} onOpenFlow={onOpenFlow} exchanges={exchanges} systems={systems} visible={visibleIds} processes={processes} request={request} canEdit={canEditFlows}/>}
  {showLogicalRegister&&relationEditor&&logical.saveRelation&&<LogicalRelationEditor relation={relationEditor.relation} focus={focus} systems={systems} onSave={logical.saveRelation} onClose={()=>setRelationEditor(null)}/>}
  {showLogicalRegister&&visibleLogicalRelations.length>0&&<div className="logicalRelationRegister">
    <table className="workspaceTable systemsTable" aria-label="Реестр логических связей">
      <thead><tr><th scope="col">ИС-источник</th><th scope="col">Связь</th><th scope="col">Целевая ИС</th>{logical.saveRelation&&<th scope="col" className="logicalRelationRowActions">Действия</th>}</tr></thead>
      <tbody>{visibleLogicalRelations.map(relation=><tr key={relation.id}>
        <td><button type="button" className="systemNameLink entityName" onClick={()=>selectSystem(relation.source_id)}>{systemNames.get(relation.source_id)}</button></td>
        <td>{logicalRelationLabels[relation.kind]||relation.kind}</td>
        <td><button type="button" className="systemNameLink entityName" onClick={()=>selectSystem(relation.target_id)}>{systemNames.get(relation.target_id)}</button></td>
        {logical.saveRelation&&<td className="logicalRelationRowActions">{editableLogicalRelation(relation.kind)&&
          <button type="button" title="Изменить связь" aria-label={`Изменить связь: ${systemNames.get(relation.source_id)} → ${systemNames.get(relation.target_id)}`}
            onClick={()=>setRelationEditor({relation})}><Pencil size={16} aria-hidden="true"/></button>}</td>}
      </tr>)}</tbody>
    </table>
  </div>}
  {!sequence&&!showLogicalRegister&&layers.systems&&<div className={editingLayers?'homeLayerEditorStage editing':'homeLayerEditorStage'}>

   {editingLayers&&<div className="homeLayerTools" role="toolbar" aria-label="Инструменты слоёв">
     <button type="button" aria-label="Сохранить области" title="Сохранить изменённые области в базе" disabled={layerBusy||!Object.keys(layerDrafts).length} onClick={()=>void saveLayerChanges()}><Save size={19} strokeWidth={1.8}/><span>Сохранить</span></button>
     <button type="button" aria-label="Отменить изменения областей" title="Отменить черновик и выйти из редактора" disabled={layerBusy} onClick={cancelLayerChanges}><X size={19} strokeWidth={1.8}/><span>Отменить</span></button>
     <div className="homeLayerToolsDraft" aria-live="polite"><span>Черновик: {Object.keys(layerDrafts).length}</span></div>
   </div>}

  <div className="homeMapGraph" ref={graphRef}><ReactFlow minZoom={0.08} nodes={canvasNodes} edges={logicalMode?logicalEdges:edges} edgeTypes={homeEdgeTypes} nodesDraggable={editingSystems}
   onNodesChange={(changes:NodeChange[])=>{
    if(!editingSystems)return
    let baseline=manualLayout?undefined:gridPositions
    for(const change of changes){
      if(change.type!=='position'||!change.position||!shownIds.has(change.id))continue
      logical.move(change.id,change.position,baseline)
      baseline=undefined
      if(!manualLayout)chooseManualLayout(true)
    }
   }} onMoveStart={event=>{if(event)pauseAutoFit()}} fitView fitViewOptions={{padding:0.15,minZoom:0.3,maxZoom:1}} nodesConnectable={editingSystems} onConnect={logical.onConnect} deleteKeyCode={null} onEdgeClick={(_,edge)=>{if(mapMode==='business')selectBusinessPair(edge.source+'|'+edge.target)}} onNodeClick={(_,node)=>{if(node.id.startsWith('component:')){onOpenComponent(node.id.slice('component:'.length));return}selectSystem(node.id)}} onPaneClick={()=>{setBusinessPair('');setProcessMenu('');setSelectedSystem('');onCloseSystem()}}><AutoFit mobileAnchorId={fittedScope===fitScope||shownIds.size<5?undefined:selectedSystem||shownSystems[0]?.id} trackNodeBounds isFitPaused={isFitPaused} layoutKey={autoFitScope} ignoreNodePrefixes="overlay:,component:" focusIds={compactAreas||logicalFocus?[...shownIds]:selectedSystemInfo?(mapMode==='business'?[...selectedNeighbors]:[selectedSystemInfo.id]):mapSystems.map(s=>s.id)} suspended={editingLayers||editingSystems}/><Background gap={20}/><Controls showInteractive={false} onZoomIn={pauseAutoFit} onZoomOut={pauseAutoFit} onFitView={()=>{manualViewportScope.current=null;setFittedScope(fitScope);setFitRequest(n=>n+1)}} fitViewOptions={{padding:0.2,maxZoom:1}}/>
   </ReactFlow></div>

   {editingLayers&&<aside className="homeLayerDock" role="complementary" aria-label="Свойства архитектурной области">
     <header><strong>Состав бизнес-области</strong></header>
     {layerError&&<p role="alert" className="homeLayerError">{layerError}</p>}
     {layerConflict&&<button type="button" className="homeLayerRefresh" disabled={layerBusy} onClick={()=>void reloadLayerRegions()}>Обновить области и отбросить мой черновик</button>}
     <label className="homeLayerGroupSelect">Область
       <select aria-label="Выбрать архитектурную область" disabled={layerBusy} value={editingAreaId} onChange={event=>setEditingAreaId(event.target.value)}>
         <optgroup label="Бизнес-категории">{overlayGroups.filter(group=>group.type==='business').map(group=><option key={group.id} value={group.id}>{group.name}</option>)}</optgroup>
       </select>
     </label>
     {editingArea&&<section className="homeLayerMemberEditor" aria-label="Состав области">
       <label>Цвет метки<input aria-label="Цвет выбранной области" type="color" disabled={layerBusy} value={groupColor(editingArea)} onChange={event=>changeArea(editingArea,{color:event.target.value})}/></label>
       <p>Отметьте системы, на карточках которых нужна метка этой области.</p>
       <div className="homeLayerMemberGrid">{eligibleSystems.map(system=><label key={system.id}>
         <input type="checkbox" disabled={layerBusy} checked={membersFor(editingArea).includes(system.id)} onChange={event=>{
           const members=membersFor(editingArea).filter(id=>id!==system.id)
           if(event.target.checked)members.push(system.id)
           changeArea(editingArea,{members})
         }}/>{system.name}</label>)}</div>
     </section>}
   </aside>}

   </div>}
  {!sequence&&!showLogicalRegister&&!layers.systems&&<div className="homeMapEmpty">Включите слой «Информационные системы», чтобы показать карту связей.</div>}
  {!sequence&&!showLogicalRegister&&<details className="overviewLegend"><summary>О карте · {systems.length} ИС · {flowCountLabel(flows.length)}</summary>
    <p>{logicalMode?'Связи, зарегистрированные между информационными системами.':mapMode==='business'?'Пунктир показывает участие систем в общих бизнес-процессах, а не направление передачи данных.':'Стрелка показывает направление передачи данных. Нажмите на число потоков, чтобы выбрать поток.'}</p>
  </details>}
  <div className="homeMapDetails">
   

   {layers.components&&<article><h3>Компоненты</h3><div className="homeMapComponentList">{components.filter(c=>visibleIds.has(c.system_id)).slice(0,60).map(c=><button key={c.id} onClick={()=>onOpenComponent(c.id)}><span aria-hidden="true">{architectureIcon(c.kind)}</span> {c.name} <small>{c.kind}</small></button>)}</div></article>}
   

  </div>
 </section>
}
