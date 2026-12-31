import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import './board.css'
import {DiagramComponentLabel, DiagramNodeLabel, diagramCardStyle} from './DiagramVisual'
import MonitoringPanel from './MonitoringPanel'
import ExistingFlowEditor, {type ExistingFlowDraft,type FlowValues} from './ExistingFlowEditor'
import {UnsavedFlowDecision} from './UnsavedFlowDecision'
import {flowPortError} from './fieldValidation'
import FlowAttributeMap from './FlowAttributeMap'
import {AutoFit} from './WorkspaceUI'
import {MousePointer2, Monitor, GitBranch, SquareDashed, StickyNote, Maximize2, Save, History, Undo2, Redo2, ClipboardCheck} from 'lucide-react'
import {ReactFlow, ReactFlowProvider, Background, Controls, Handle, NodeResizer, useNodesState, useReactFlow, MarkerType, Position, type Node, type NodeChange, type NodeProps} from '@xyflow/react'
import {compactComponentLayout,flowCountLabel} from './graphLayout'
import {ReciprocalEdge} from './ReciprocalEdge'
import {ObstacleAwareEdge} from './ObstacleAwareEdge'
import {FlowPortHandles, autoFlowPorts, closestVisiblePort, type FlowPortPair, type FlowEnd} from './flowPorts'

type VM = {id:string;system_id:string;parent_id?:string|null;kind:string;name:string;description?:string;details:Record<string,unknown>}
type Network = {id:string;name:string;kind:string}
type NIC = {id:string;item_id:string;name:string;zone_id:string|null;vlan_id:string|null;vrf_id:string|null}
type Flow = {id:string;source_id:string;target_id:string;name:string;protocol:string;port:string;security:string;data_description:string;schedule:string;verification:string}
type Change = {action:'create_vm'|'create_network'|'create_flow'|'update_flow'|'create_interface'|'move_interface'|'update_vm';id?:string;system_id?:string;name?:string;kind?:string;description?:string;source_id?:string;target_id?:string;protocol?:string;port?:string;security?:string;data_description?:string;schedule?:string;verification?:string;interface_id?:string;item_id?:string;interface_name?:string;network_id?:string|null;previous_network_id?:string|null;previous_name?:string;previous_description?:string;previous_flow?:FlowValues;previous_source_id?:string;previous_target_id?:string;details_patch?:Record<string,string>;previous_details?:Record<string,unknown>;network_field?:'zone_id'|'vlan_id'|'vrf_id'}
type Preview = {changes:Array<{action:string;id:string;before:unknown;after:unknown;field?:string;endpoints?:{before:[string,string];after:[string,string]}}>;count:number}
type Props = {systemId:string;demoMode:boolean;ownerName?:string;ownerBySystemId?:Record<string,string>;items:VM[];networks:Network[];interfaces:NIC[];flows:Flow[];savedPositions?:Record<string,{x:number;y:number}>;onPositionChange?:(node:Node)=>void;request:<T>(url:string,init?:RequestInit)=>Promise<T>;onCommitted:()=>Promise<void>;onEditNetwork?:(id:string)=>void;onDraftStateChange?:(pending:boolean)=>void}
type HistoryEntry = {id:string;timestamp:string;reason:string;changes:Preview['changes'];audit_ids?:string[]}
type BoardLayoutReceipt = {audit_id:string;proof:string}
function confirmationSummary(changes:HistoryEntry['changes']){
 const change=changes[0]
 if(changes.length!==1||change.action!=='confirm_technical_decision_implementation'||!change.after||typeof change.after!=='object')return null
 const {revision,checks_count:checks}=change.after as {revision?:unknown;checks_count?:unknown}
 if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||
    typeof checks!=='number'||!Number.isSafeInteger(checks)||checks<1)return null
 return {revision,checks}
}

type Tool = 'move'|'vm'|'flow'|'network'|'note'
type BoardNote = {id:string;x:number;y:number;text:string}
// Eight geometrically independent handles per VM, each usable for outgoing
// and incoming data flows. Target handles are invisible but stay measurable.
function BoardComponentNode({data}:NodeProps){
 const drawing=Boolean(data.flowMode)
 const props=data as {label:React.ReactNode;flowMode?:boolean;onDirectClick?:()=>void;onInspectClick?:()=>void;
  onStartFlow?:(handle:string,event:React.PointerEvent<HTMLDivElement>)=>void;
  onMoveFlow?:(event:React.PointerEvent<HTMLDivElement>)=>void;
  onFinishFlow?:(event:React.PointerEvent<HTMLDivElement>)=>void}
 return <>
  <div className="boardComponentClickArea" onClick={event=>{
    if(drawing){event.stopPropagation();props.onDirectClick?.();return}
    if(props.onInspectClick){event.stopPropagation();props.onInspectClick()}
   }}>{props.label}</div>
  <FlowPortHandles visible={drawing} sourcePointerDown={props.onStartFlow}
    sourcePointerMove={props.onMoveFlow} sourcePointerUp={props.onFinishFlow}/>
 </>
}
function BoardNetworkNode({data}:NodeProps){
 const options=data as {label:React.ReactNode;resizable?:boolean;onResize?:(size:{x:number;y:number;width:number;height:number})=>void;onResizeEnd?:()=>void;onPointerDown?:(event:React.PointerEvent<HTMLDivElement>)=>void;onPointerMove?:(event:React.PointerEvent<HTMLDivElement>)=>void;onPointerUp?:(event:React.PointerEvent<HTMLDivElement>)=>void;onPointerCancel?:(event:React.PointerEvent<HTMLDivElement>)=>void}
 return <>
  <div className="boardNetworkDragArea" onMouseDown={event=>{
    // React Flow's pane pans on the compatibility mousedown, separately
    // from pointerdown. Stop that event so the network's pointer-captured
    // drag moves the VRF/VLAN rather than translating the entire viewport.
    event.preventDefault();event.stopPropagation()
   }} onPointerDown={options.onPointerDown} onPointerMove={options.onPointerMove} onPointerUp={options.onPointerUp} onPointerCancel={options.onPointerCancel}>{options.label}</div>
  <NodeResizer isVisible={Boolean(options.resizable)} minWidth={140} minHeight={90}
   lineStyle={{borderColor:'#2563eb'}} handleStyle={{width:9,height:9,border:'1px solid #fff',borderRadius:2,background:'#2563eb'}}
   onResize={(_,params)=>options.onResize?.({x:params.x,y:params.y,width:params.width,height:params.height})} onResizeEnd={()=>options.onResizeEnd?.()}/>
 </>
}
const boardNodeTypes={boardComponent:BoardComponentNode,boardNetwork:BoardNetworkNode}
type Rect = {id:string;name:string;kind:string;x:number;y:number;width:number;height:number}
type Geometry = {x:number;y:number;width?:number;height?:number;parent_id?:string}
// Local editing history never rewrites the immutable server audit.
type BoardSnapshot = {
 nodes:Node[];rectangles:Rect[];changes:Change[];parents:Record<string,string>;
 flowAnchors:Record<string,FlowPortPair>;notes:BoardNote[];layoutDirty:boolean
}
const makeId=()=>crypto.randomUUID()
const rectContains=(r:Rect,p:{x:number;y:number})=>p.x>=r.x&&p.x<=r.x+r.width&&p.y>=r.y&&p.y<=r.y+r.height
// Nested rectangles are presentation groups only; no NIC or L3 membership is implied.
const rectFullyInside=(outer:Rect,inner:Rect)=>inner.id!==outer.id&&inner.x>=outer.x&&inner.y>=outer.y&&inner.x+inner.width<=outer.x+outer.width&&inner.y+inner.height<=outer.y+outer.height
const permittedParent=(childKind:string,parentKind:string)=>childKind==='vrf'?parentKind==='zone':childKind==='vlan'?(parentKind==='vrf'||parentKind==='zone'):childKind==='zone'?parentKind==='zone':true
const descendants=(root:string,parents:Record<string,string>):Set<string>=>{
 const result=new Set<string>(),queue=[root]
 for(let i=0;i<queue.length;i++){
  for(const [child,parent] of Object.entries(parents)){
   if(parent===queue[i]&&!result.has(child)){result.add(child);queue.push(child)}
  }
 }
 return result
}
const fieldForKind=(kind:string):'zone_id'|'vlan_id'|'vrf_id'=>kind==='vlan'?'vlan_id':kind==='vrf'?'vrf_id':'zone_id'
// Save uncommitted UI work across navigating away from the editor in the same tab.
// This is a local draft only: the API registry is changed by /api/board/commit.
type StoredBoardDraft={changes:Change[];rectangles:Rect[];positions:Record<string,{x:number;y:number}>;parents?:Record<string,string>;flowAnchors?:Record<string,FlowPortPair>;reason:string}
const draftKey=(systemId:string)=>'architecture-hub:board-draft:v1:'+systemId
function readBoardDraft(systemId:string):StoredBoardDraft|null{
 try{
  const raw=sessionStorage.getItem(draftKey(systemId))
  if(!raw)return null
  const value=JSON.parse(raw) as Partial<StoredBoardDraft>
  if(!Array.isArray(value.changes)||!Array.isArray(value.rectangles)||!value.changes.length)return null
  return {changes:value.changes.filter(c=>c&&typeof c.action==='string'),rectangles:value.rectangles.filter(r=>r&&typeof r.id==='string'),positions:value.positions&&typeof value.positions==='object'?value.positions:{},parents:value.parents&&typeof value.parents==='object'?value.parents:{},flowAnchors:value.flowAnchors&&typeof value.flowAnchors==='object'?value.flowAnchors:{},reason:typeof value.reason==='string'?value.reason:''}
 }catch{return null}
}

function Editor({systemId,demoMode,ownerName='',ownerBySystemId={},items,networks,interfaces,flows,savedPositions={},onPositionChange,request,onCommitted,onEditNetwork,onDraftStateChange}:Props){
 const [restoredDraft]=useState<StoredBoardDraft|null>(()=>readBoardDraft(systemId))
 const [tool,setTool]=useState<Tool>('move')
 const [dockCollapsed,setDockCollapsed]=useState(false)
 const flowDraftRef=useRef<ExistingFlowDraft>(null)
 const [pendingFlowExit,setPendingFlowExit]=useState<null|(()=>void)>(null)
 const leaveExistingFlow=(action:()=>void)=>{
   if(pendingFlowExit)return
   if(flowDraftRef.current?.isDirty()){setPendingFlowExit(()=>action);return}
   action()
 }
 const closeExistingFlow=()=>leaveExistingFlow(()=>{
   setSelectedExistingFlowId('');setSelectedEdgeFlowIds([]);setFrom('');setTo('')
 })
 useEffect(()=>{
   const onEscape=(event:KeyboardEvent)=>{
     if(event.key!=='Escape'||event.defaultPrevented||pendingFlowExit||contextMenu||
       !flowDraftRef.current||document.querySelector('[aria-modal="true"]'))return
     event.preventDefault()
     closeExistingFlow()
   }
   document.addEventListener('keydown',onEscape)
   return()=>document.removeEventListener('keydown',onEscape)
 })
 const [notes,setNotes]=useState<BoardNote[]>([])
 const persistedNotes=useRef<BoardNote[]>([])
 const [noteText,setNoteText]=useState('')
 const [selectedNoteId,setSelectedNoteId]=useState('')
 const [contextMenu,setContextMenu]=useState<null|{kind:'vm'|'network'|'flow'|'note'|'pane';id:string;flowIds?:string[];x:number;y:number}>(null)
 const [deleteBusy,setDeleteBusy]=useState(false)
 useEffect(()=>{
   if(!contextMenu)return
   const dismiss=(event:PointerEvent)=>{
     if(!(event.target as Element)?.closest?.('.boardContextMenu'))setContextMenu(null)
   }
   const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setContextMenu(null)}
   document.addEventListener('pointerdown',dismiss)
   document.addEventListener('keydown',escape)
   return()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape)}
 },[contextMenu])
 const [drawingConnection,setDrawingConnection]=useState(false)
 const [draggingNode,setDraggingNode]=useState(false)
 const [canvasInteracted,setCanvasInteractedState]=useState(false)
 // The queued fit callback can run before React applies the state change.
 // Freeze the camera synchronously as soon as the user takes the canvas.
 const canvasInteractedRef=useRef(false)
 const setCanvasInteracted=useCallback((value:boolean)=>{
   canvasInteractedRef.current=value;setCanvasInteractedState(value)
 },[])
 const boardCanvasRef=useRef<HTMLDivElement>(null)
 // A React Flow click may be lost while its node remounts or AutoFit settles.
 // Track a short pointer tap independently of the delegated node click.
 const vmTap=useRef<null|{id:string;x:number;y:number;moved:boolean}>(null)
 const flowGesture=useRef<{sourceId:string;sourceHandle:string;start:{x:number;y:number}}|null>(null)
 const retargetGesture=useRef<{flowId:string;end:FlowEnd}|null>(null)
 const [preferredSourceHandle,setPreferredSourceHandle]=useState('')
 const [flowGhost,setFlowGhost]=useState<{start:{x:number;y:number};end:{x:number;y:number}}|null>(null)
 const [inspectedId,setInspectedId]=useState<string|null>(null)
 const [inspectedNetworkId,setInspectedNetworkId]=useState<string|null>(null)
 const [focusDependencies,setFocusDependencies]=useState(false)
 const [editingPassport,setEditingPassport]=useState(false)
 const [passportDraft,setPassportDraft]=useState({name:'',description:'',purpose:'',environment:''})
 const [changes,setChanges]=useState<Change[]>(()=>restoredDraft?.changes||[])
 const [layoutDirty,setLayoutDirtyState]=useState(false)
 const layoutDirtyRef=useRef(false)
 const hydratedLayout=useRef(false)
 const setLayoutDirty=useCallback((value:boolean)=>{
   layoutDirtyRef.current=value;setLayoutDirtyState(value)
 },[])
 const [layoutReady,setLayoutReady]=useState(false)
 const [cameraReady,setCameraReady]=useState(false)
 const markCameraReady=useCallback(()=>setCameraReady(true),[])
 const [layoutBusy,setLayoutBusy]=useState(false)
 const [layoutMessage,setLayoutMessage]=useState('')
 // Hints are temporary and must not obstruct the architecture canvas.
 useEffect(()=>{
  if(!layoutMessage)return
  const timeout=window.setTimeout(()=>setLayoutMessage(''),4000)
  return()=>window.clearTimeout(timeout)
 },[layoutMessage])
 const [reason,setReason]=useState(restoredDraft?.reason||'')
 const [preview,setPreview]=useState<Preview|null>(null)
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [history,setHistory]=useState<HistoryEntry[]>([])
 const [showHistory,setShowHistory]=useState(false)
 const [showAllHistory,setShowAllHistory]=useState(false)
 const [historyPending,setHistoryPending]=useState(false)
 const [historyError,setHistoryError]=useState(false)
 const historyRequest=useRef(0)
 const historyDialogRef=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
   const dialog=historyDialogRef.current
   if(showHistory&&dialog&&!dialog.open)dialog.showModal()
 },[showHistory])
 const [name,setName]=useState('')
 const [kind,setKind]=useState<'zone'|'vlan'|'vrf'>('zone')
 const [from,setFrom]=useState('')
 const [selectedDraftFlowId,setSelectedDraftFlowId]=useState('')
 const [selectedExistingFlowId,setSelectedExistingFlowId]=useState('')
 const [selectedEdgeFlowIds,setSelectedEdgeFlowIds]=useState<string[]>([])
 const [to,setTo]=useState('')
 const [direction,setDirection]=useState<'forward'|'reverse'|'both'>('forward')
 const [protocol,setProtocol]=useState('') // Unknown until an architect confirms the transport.
 const [port,setPort]=useState('')
 const [security,setSecurity]=useState('unknown')

 const [snapToGrid,setSnapToGrid]=useState(false)
 const [drawing,setDrawing]=useState<{x:number;y:number}|null>(null)
 const networkStart=useRef<{x:number;y:number}|null>(null)
 const networkNameInput=useRef<HTMLInputElement>(null)
 const networkStartPixel=useRef<{x:number;y:number}|null>(null)
 const [networkPreview,setNetworkPreview]=useState<{x:number;y:number;width:number;height:number}|null>(null)
 const [reviewOpen,setReviewOpen]=useState(Boolean(restoredDraft?.changes.length))
 const [parents,setParents]=useState<Record<string,string>>(restoredDraft?.parents||{})
 const [flowAnchors,setFlowAnchors]=useState<Record<string,FlowPortPair>>(restoredDraft?.flowAnchors||{})
 const persistedFlowAnchors=useRef<Record<string,FlowPortPair>>({})
 const persistedParents=useRef<Record<string,string>>({})
 const [pendingGrouping,setPendingGrouping]=useState<null|{id:string;name:string;from:string|null;to:string|null;newlyCreated?:boolean;snapshot?:{rects:Rect[];nodes:Node[];dirty:boolean}}>(null)
 const [nicForGrouping,setNicForGrouping]=useState('')
 const [newNicName,setNewNicName]=useState('eth0')
 const dragSnapshot=useRef<null|{rects:Rect[];nodes:Node[];dirty:boolean}>(null)
 const [rectangles,setRectangles]=useState<Rect[]>(()=>{
   const relevant = networks.filter(n=>interfaces.some(nic=>nic[fieldForKind(n.kind)]===n.id&&items.some(item=>item.id===nic.item_id)))
   const heights=relevant.map(n=>{
     const members=items.filter(item=>interfaces.some(nic=>nic.item_id===item.id&&nic[fieldForKind(n.kind)]===n.id)).length
     return Math.max(340,90+Math.ceil(members/2)*175)
   })
   const defaults=relevant.map((n,i)=>{
     const row=Math.floor(i/2)
     let y=60
     for(let previous=0;previous<row;previous++)y+=Math.max(heights[previous*2]||0,heights[previous*2+1]||0)+50
     return {id:n.id,name:n.name,kind:n.kind,x:60+(i%2)*600,y,width:540,height:heights[i]}
   })
   const validIds=new Set([...networks.map(n=>n.id),...(restoredDraft?.changes||[]).filter(c=>c.action==='create_network').map(c=>c.id)])
   const restored=(restoredDraft?.rectangles||[]).filter(r=>validIds.has(r.id))
   const restoredIds=new Set(restored.map(r=>r.id))
   return [...defaults.filter(r=>!restoredIds.has(r.id)),...restored]
 })
 const initialNodes=useMemo<Node[]>(()=>{
   const positions=compactComponentLayout(items.map(i=>i.id),flows.filter(f=>items.some(i=>i.id===f.source_id)&&items.some(i=>i.id===f.target_id)).map(f=>({source:f.source_id,target:f.target_id})))
   return items.map((item,i)=>{
     const membership=interfaces.find(n=>n.item_id===item.id)
     const group=rectangles.find(r=>membership?.[fieldForKind(r.kind)]===r.id)
     const members=group?items.filter(v=>interfaces.some(n=>n.item_id===v.id&&n[fieldForKind(group.kind)]===group.id)):[]
     const index=group?members.findIndex(v=>v.id===item.id):i
     const position=savedPositions[item.id]|| (group?{x:group.x+25+(index%2)*265,y:group.y+65+Math.floor(index/2)*175}:positions[item.id]||{x:70+(i%4)*280,y:80+Math.floor(i/4)*175})
     return {id:item.id,type:'boardComponent',position,sourcePosition:Position.Bottom,targetPosition:Position.Top,data:{label:<DiagramComponentLabel name={item.name} kind={item.kind} subtitle={ownerBySystemId[item.system_id]||ownerName} detail={item.kind+' · '+String(item.details.environment||'Среда не задана')} purpose={item.description?.trim()||String(item.details.purpose||item.details.role||'Назначение не описано')}/>,flowMode:tool==='flow'},style:diagramCardStyle({zIndex:2})}
   })
 },[items,flows,interfaces,ownerName,ownerBySystemId,tool]) // Keep dragged coordinates in React Flow during the editing session.
 const restoredNodes:Node[]=[...initialNodes,...(restoredDraft?.changes||[]).filter(c=>c.action==='create_vm'&&c.id&&c.name).filter(c=>!initialNodes.some(n=>n.id===c.id)).map((c,i)=>({
   id:c.id!,type:'boardComponent',position:restoredDraft?.positions[c.id!]||{x:90+(i%4)*280,y:100+Math.floor(i/4)*175},
   sourcePosition:Position.Bottom,targetPosition:Position.Top,
   data:{label:<DiagramNodeLabel name={c.name||"ВМ без имени"} kind="vm" subtitle={ownerName} detail="ВМ · Черновик"/>,flowMode:tool==='flow'},
   style:diagramCardStyle({border:'1px dashed #d97706'})
  }))]
 const [nodes,setNodes,onNodesChange]=useNodesState<Node>(restoredNodes)
 // A geometry response is not a stable screen position: the initial fit
 // may still move/scale the frame. Do not expose a drag/resize target until
 // the fitted camera is ready (or the queued fit was safely skipped).
 const emptyCanvas=!nodes.length&&!rectangles.length&&!notes.length
 const editReady=layoutReady&&(cameraReady||emptyCanvas)
 useEffect(()=>{if(layoutReady&&emptyCanvas)markCameraReady()},[layoutReady,emptyCanvas,markCameraReady])
 const [undoStack,setUndoStack]=useState<BoardSnapshot[]>([])
 const [redoStack,setRedoStack]=useState<BoardSnapshot[]>([])
 const resizeRecorded=useRef<string|null>(null)
 const dragHistoryRecorded=useRef(false)
 const snapshotBoard=():BoardSnapshot=>({
   nodes:nodes.map(node=>({...node,position:{...node.position}})),
   rectangles:rectangles.map(rect=>({...rect})),
   changes:changes.map(change=>({...change})),
   parents:{...parents},
   flowAnchors:Object.fromEntries(Object.entries(flowAnchors).map(([id,pair])=>[id,{...pair}])),
   notes:notes.map(note=>({...note})),layoutDirty
 })
 const recordUndo=()=>{
   if(busy||layoutBusy)return
   const before=snapshotBoard()
   setUndoStack(previous=>[...previous.slice(-39),before])
   setRedoStack([])
 }
 const restoreBoard=(snapshot:BoardSnapshot)=>{
   setNodes(snapshot.nodes.map(node=>({...node,position:{...node.position}})))
   setRectangles(snapshot.rectangles.map(rect=>({...rect})))
   setChanges(snapshot.changes.map(change=>({...change})))
   setParents({...snapshot.parents});setFlowAnchors({...snapshot.flowAnchors})
   setNotes(snapshot.notes.map(note=>({...note})))
   setLayoutDirty(snapshot.layoutDirty);setPendingGrouping(null)
   setSelectedDraftFlowId('');setSelectedExistingFlowId('');setSelectedEdgeFlowIds([])
   setSelectedNoteId('');setInspectedId(null);setInspectedNetworkId(null)
   setPreview(null);setReviewOpen(snapshot.changes.length>0);setTool('move');setError('')
   for(const node of snapshot.nodes)onPositionChange?.(node)
 }
 const undo=()=>{
   if(!undoStack.length||busy||layoutBusy||pendingGrouping||showHistory||preview||deleteBusy)return
   const previous=undoStack[undoStack.length-1],current=snapshotBoard()
   setUndoStack(stack=>stack.slice(0,-1))
   setRedoStack(stack=>[...stack.slice(-39),current])
   restoreBoard(previous);setLayoutMessage('Последнее действие отменено. Для записи нажмите «Сохранить».')
 }
 const redo=()=>{
   if(!redoStack.length||busy||layoutBusy||pendingGrouping||showHistory||preview||deleteBusy)return
   const next=redoStack[redoStack.length-1],current=snapshotBoard()
   setRedoStack(stack=>stack.slice(0,-1))
   setUndoStack(stack=>[...stack.slice(-39),current])
   restoreBoard(next);setLayoutMessage('Действие повторено. Для записи нажмите «Сохранить».')
 }
 useEffect(()=>{
   const handle=(event:KeyboardEvent)=>{
     if(!(event.ctrlKey||event.metaKey)||event.altKey)return
     const element=event.target as HTMLElement|null
     if(element?.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]'))return
     const key=event.key.toLowerCase()
     if(key==='z'&&!event.shiftKey&&undoStack.length&&!busy&&!layoutBusy&&!pendingGrouping&&!preview&&!showHistory&&!deleteBusy){
       event.preventDefault();undo()
     }else if(((key==='z'&&event.shiftKey)||key==='y')&&redoStack.length&&!busy&&!layoutBusy&&!pendingGrouping&&!preview&&!showHistory&&!deleteBusy){
       event.preventDefault();redo()
     }
   }
   window.addEventListener('keydown',handle)
   return ()=>window.removeEventListener('keydown',handle)
 },[undoStack,redoStack,busy,layoutBusy,pendingGrouping,preview,showHistory,deleteBusy,nodes,rectangles,changes,parents,flowAnchors,notes,layoutDirty])
 const visualGroupDrag=useRef<{id:string;origin:{x:number;y:number};rects:Rect[];members:Node[]}|null>(null)
 const manualNetworkDrag=useRef<{id:string;startPointer:{x:number;y:number};startPosition:{x:number;y:number};lastPosition:{x:number;y:number};moved:boolean}|null>(null)
 const startVisualGroupDrag=(node:Node)=>{
   dragSnapshot.current={rects:rectangles.map(r=>({...r})),nodes:nodes.map(n=>({...n,position:{...n.position}})),dirty:layoutDirty}
   if(!node.id.startsWith('network:')){visualGroupDrag.current=null;return}
   const parent=rectangles.find(r=>r.id===node.id.slice('network:'.length))
   if(!parent){visualGroupDrag.current=null;return}
   const childIds=descendants(node.id,parents)
   visualGroupDrag.current={id:node.id,origin:{x:parent.x,y:parent.y},
     rects:rectangles.filter(rect=>childIds.has('network:'+rect.id)),
     members:nodes.filter(n=>childIds.has(n.id))}
 }
 const updateVisualGroupDrag=(node:Node,finished=false)=>{
   const group=visualGroupDrag.current
   if(!group||group.id!==node.id)return
   const dx=node.position.x-group.origin.x,dy=node.position.y-group.origin.y
   if(!dx&&!dy){if(finished)visualGroupDrag.current=null;return}
   const childPositions=new Map(group.rects.map(r=>[r.id,{x:r.x+dx,y:r.y+dy}]))
   setRectangles(previous=>previous.map(rect=>childPositions.has(rect.id)?{...rect,...childPositions.get(rect.id)!}:rect))
   const vmPositions=new Map(group.members.map(member=>[member.id,{x:member.position.x+dx,y:member.position.y+dy}]))
   setNodes(previous=>previous.map(member=>vmPositions.has(member.id)?{...member,position:vmPositions.get(member.id)!}:member))
   if(finished){
     for(const member of group.members)onPositionChange?.({...member,position:vmPositions.get(member.id)!})
     setLayoutDirty(true)
     setLayoutMessage('Группа с вложенными объектами перемещена. Сохраните расположение.')
     visualGroupDrag.current=null
   }
 }
 const candidateGroup=(node:Node):string|null=>{
   const child=node.id.startsWith('network:')?rectangles.find(r=>r.id===node.id.slice(8)):undefined
   const point=child?{x:node.position.x+child.width/2,y:node.position.y+child.height/2}:{x:node.position.x+100,y:node.position.y+45}
   const excluded=descendants(node.id,parents)
   const candidates=rectangles.filter(r=>!excluded.has('network:'+r.id)&&'network:'+r.id!==node.id&&
     (!child||permittedParent(child.kind,r.kind))&&rectContains(r,point)&&
     (!child||rectFullyInside(r,{...child,x:node.position.x,y:node.position.y})))
   candidates.sort((a,b)=>a.width*a.height-b.width*b.height)
   return candidates.length?'network:'+candidates[0].id:null
 }
 const finishVisualDrop=(node:Node)=>{
   updateVisualGroupDrag(node,true)
   const target=candidateGroup(node),previous=parents[node.id]||null
   if(target!==previous){
     const label=node.id.startsWith('network:')?rectangles.find(r=>r.id===node.id.slice(8))?.name:items.find(v=>v.id===node.id)?.name
     setPendingGrouping({id:node.id,name:label||node.id,from:previous,to:target,snapshot:dragSnapshot.current||undefined})
     setNicForGrouping('');setNewNicName('eth0')
     setInspectedId(null);setInspectedNetworkId(null)
   }else dragHistoryRecorded.current=false
   dragSnapshot.current=null
 }
 // Network containers are manipulated through a dedicated pointer-captured
 // title bar. React Flow's controlled node updates can otherwise lose a drag
 // when network geometry is represented by rectangles instead of useNodesState.
 const beginManualNetworkDrag=(id:string,event:React.PointerEvent<HTMLDivElement>)=>{
   if(tool!=='move'||event.button!==0)return
   if(!editReady){setLayoutMessage('Сохранённое расположение загружается. Перемещение станет доступно после загрузки.');return}
   const rect=rectangles.find(r=>r.id===id)
   if(!rect)return
   event.stopPropagation();event.preventDefault()
   setCanvasInteracted(true)
   const origin=screenToFlowPosition({x:event.clientX,y:event.clientY})
   manualNetworkDrag.current={id,startPointer:origin,startPosition:{x:rect.x,y:rect.y},lastPosition:{x:rect.x,y:rect.y},moved:false}
   startVisualGroupDrag({id:'network:'+id,position:{x:rect.x,y:rect.y}} as Node)
   event.currentTarget.setPointerCapture(event.pointerId)
 }
 const moveManualNetworkDrag=(id:string,event:React.PointerEvent<HTMLDivElement>)=>{
   const drag=manualNetworkDrag.current
   if(!drag||drag.id!==id)return
   event.stopPropagation()
   const pointer=screenToFlowPosition({x:event.clientX,y:event.clientY})
   const position={x:drag.startPosition.x+pointer.x-drag.startPointer.x,y:drag.startPosition.y+pointer.y-drag.startPointer.y}
   drag.lastPosition=position
   if(Math.hypot(position.x-drag.startPosition.x,position.y-drag.startPosition.y)<3&&!drag.moved)return
   if(!drag.moved){recordUndo();dragHistoryRecorded.current=true}
   drag.moved=true
   setDraggingNode(true)
   setRectangles(previous=>previous.map(rect=>rect.id===id?{...rect,...position}:rect))
   updateVisualGroupDrag({id:'network:'+id,position} as Node)
 }
 const finishManualNetworkDrag=(id:string,event:React.PointerEvent<HTMLDivElement>)=>{
   const drag=manualNetworkDrag.current
   if(!drag||drag.id!==id)return
   event.stopPropagation()
   if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)
   manualNetworkDrag.current=null
   setDraggingNode(false)
   if(drag.moved){
     const node={id:'network:'+id,position:drag.lastPosition} as Node
     finishVisualDrop(node);moveNode(node)
   }else{
     visualGroupDrag.current=null;dragSnapshot.current=null
     setInspectedNetworkId(id);setInspectedId(null);setFocusDependencies(false)
   }
 }
 const cancelManualNetworkDrag=(id:string,event:React.PointerEvent<HTMLDivElement>)=>{
   const drag=manualNetworkDrag.current
   if(!drag||drag.id!==id)return
   event.stopPropagation()
   if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)
   const before=dragSnapshot.current
   manualNetworkDrag.current=null;visualGroupDrag.current=null;dragSnapshot.current=null
   if(drag.moved&&before){
     setRectangles(before.rects);setNodes(before.nodes);setLayoutDirty(before.dirty)
     for(const node of before.nodes)onPositionChange?.(node)
     if(dragHistoryRecorded.current)setUndoStack(stack=>stack.slice(0,-1))
     setRedoStack([]);dragHistoryRecorded.current=false
   }
   setDraggingNode(false)
 }
 const updateNetworkSize=(id:string,size:{x:number;y:number;width:number;height:number})=>{
   const current=rectangles.find(r=>r.id===id)
   if(!current)return
   const childIds=descendants('network:'+id,parents),next={...current,...size}
   const overflowingRect=rectangles.some(r=>childIds.has('network:'+r.id)&&!rectFullyInside(next,r))
   const overflowingVM=nodes.some(n=>childIds.has(n.id)&&
     (!rectContains(next,{x:n.position.x,y:n.position.y})||
      !rectContains(next,{x:n.position.x+195,y:n.position.y+95})))
   if(overflowingRect||overflowingVM){
     setLayoutMessage('Граница не может исключать связанные объекты. Сначала переместите их или увеличьте контейнер.')
     return
   }
   if(resizeRecorded.current!==id){recordUndo();resizeRecorded.current=id}
   setRectangles(prev=>prev.map(r=>r.id===id?next:r))
   setLayoutDirty(true)
 }

 useEffect(()=>{
  onDraftStateChange?.(changes.length>0||layoutDirty)
 },[changes.length,layoutDirty,onDraftStateChange])
 useEffect(()=>{
  try{
   if(!changes.length){sessionStorage.removeItem(draftKey(systemId));return}
   sessionStorage.setItem(draftKey(systemId),JSON.stringify({
    changes,rectangles,parents,flowAnchors,reason,
    positions:Object.fromEntries(nodes.map(n=>[n.id,{x:n.position.x,y:n.position.y}]))
   } satisfies StoredBoardDraft))
  }catch{/* Storage might be unavailable: the visible draft remains in memory. */}
 },[changes,rectangles,parents,flowAnchors,reason,nodes,systemId])
 useEffect(()=>{
  if(!changes.length)return
  const preventClose=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
  window.addEventListener('beforeunload',preventClose)
  return ()=>window.removeEventListener('beforeunload',preventClose)
 },[changes.length])

 // Keep the editor in sync when the selected system or inventory changes,
 // without resetting coordinates that the user has already dragged.
 useEffect(()=>{
   const currentIds=new Set([...initialNodes.map(node=>node.id),...changes.filter(c=>c.action==='create_vm').map(c=>c.id!).filter(Boolean)])
   setNodes(previous=>{
     const retained=previous.filter(node=>currentIds.has(node.id))
     const retainedIds=new Set(retained.map(node=>node.id))
     const added=initialNodes.filter(node=>!retainedIds.has(node.id))
     const synced=retained.map(node=>node.id.startsWith('network:')?node:{...node,data:{...node.data,flowMode:tool==='flow'}})
     if(!added.length&&retained.length===previous.length&&synced.every((node,i)=>node.data.flowMode===previous[i]?.data.flowMode))return previous
     return [...synced,...added]
   })
 },[initialNodes,changes,setNodes,tool])
 const {screenToFlowPosition,fitView}=useReactFlow()
 const allVMs=useMemo<VM[]>(()=>[...items,...changes.filter(c=>c.action==='create_vm').map(c=>({id:c.id!,name:c.name!,system_id:systemId,kind:'vm',description:'',details:{} as Record<string,unknown>}))],[items,changes,systemId])
 const flowEndpointLabel=(ids:[string,string])=>ids.map(id=>allVMs.find(vm=>vm.id===id)?.name||id).join(' → ')
 const allNetworks=[...networks,...changes.filter(c=>c.action==='create_network').map(c=>({id:c.id!,name:c.name!,kind:c.kind!}))]
 const visibleRects=rectangles.filter(r=>allNetworks.some(n=>n.id===r.id))
 const draftNetworks=new Set(changes.filter(c=>c.action==='create_network').map(c=>c.id))
 const backgroundNodes:Node[]=visibleRects.map(r=>({id:'network:'+r.id,type:'boardNetwork',position:{x:r.x,y:r.y},width:r.width,height:r.height,measured:{width:r.width,height:r.height},draggable:false,selectable:true,connectable:false,data:{onPointerDown:(event:React.PointerEvent<HTMLDivElement>)=>beginManualNetworkDrag(r.id,event),onPointerMove:(event:React.PointerEvent<HTMLDivElement>)=>moveManualNetworkDrag(r.id,event),onPointerUp:(event:React.PointerEvent<HTMLDivElement>)=>finishManualNetworkDrag(r.id,event),onPointerCancel:(event:React.PointerEvent<HTMLDivElement>)=>cancelManualNetworkDrag(r.id,event),resizable:editReady&&tool==='move',onResize:(size:{x:number;y:number;width:number;height:number})=>updateNetworkSize(r.id,size),onResizeEnd:()=>{resizeRecorded.current=null},label:<div className="boardNetworkLabel"><strong>{r.name} · {r.kind.toUpperCase()}</strong><small>{draftNetworks.has(r.id)?'Черновик · ещё не сохранён':parents['network:'+r.id]?'В группе: '+(allNetworks.find(n=>'network:'+n.id===parents['network:'+r.id])?.name||'сеть'):'Свободная зона'} · {tool==='move'?'Тяните край для изменения размера':''}</small></div>},style:{width:r.width,height:r.height,background:draftNetworks.has(r.id)?'#fff7ed29':'#dbeafe15',border:draftNetworks.has(r.id)?'2px dashed #d97706':'2px dashed #2563eb',borderRadius:9,zIndex:10+(()=>{let depth=0,p=parents['network:'+r.id];while(p&&depth<10){depth++;p=parents[p]}return depth})(),pointerEvents:'none',textAlign:'left',padding:12,fontSize:13,color:'#1e40af'}}))
 const noteNodes:Node[]=notes.map(note=>({id:'note:'+note.id,type:'default',position:{x:note.x,y:note.y},initialWidth:200,initialHeight:90,measured:{width:200,height:90},draggable:tool==='move',selectable:true,data:{label:<div className="boardStickyNote"><strong>Заметка</strong><p>{note.text}</p></div>},style:{width:200,padding:12,background:'#fff4c2',border:'1px solid #d1aa3d',borderRadius:9,boxShadow:'0 3px 8px #00000019',whiteSpace:'pre-wrap',overflowWrap:'anywhere',zIndex:35}}))
 const graphNodes=[...backgroundNodes,...nodes,...noteNodes]
 // A pair of machines has one readable connection; its technical flows stay separate records.
 const pendingFlows=changes.filter(c=>c.action==='create_flow').map(c=>({id:c.id!,source_id:c.source_id!,target_id:c.target_id!,protocol:c.protocol||'',port:c.port||'',name:c.name||'',security:c.security||'unknown',data_description:c.data_description||'',schedule:'',verification:'draft'}))
 const effectiveSavedFlows=flows.map(flow=>{
   const edit=changes.find(c=>c.action==='update_flow'&&c.id===flow.id)
   return edit?{...flow,source_id:edit.source_id??flow.source_id,target_id:edit.target_id??flow.target_id,name:edit.name??flow.name,protocol:edit.protocol??flow.protocol,port:edit.port??flow.port,security:edit.security??flow.security,
     data_description:edit.data_description??flow.data_description,schedule:edit.schedule??flow.schedule,verification:edit.verification??flow.verification}:flow
 })
 const effectiveFlows=[...effectiveSavedFlows,...pendingFlows]
 const automaticPorts=(source:string,target:string):FlowPortPair=>{
   const a=nodes.find(n=>n.id===source),b=nodes.find(n=>n.id===target)
   return autoFlowPorts(
     {x:(a?.position.x||0)+110,y:(a?.position.y||0)+50},
     {x:(b?.position.x||0)+110,y:(b?.position.y||0)+50}
   )
 }
 const portsForFlow=(flow:Flow):FlowPortPair=>flowAnchors[flow.id]||automaticPorts(flow.source_id,flow.target_id)
 // Two flows share a painted arrow only if both actual endpoint handles match.
 const flowGroupKey=(flow:Flow)=>{
   const anchors=portsForFlow(flow)
   return [flow.source_id,flow.target_id,anchors.source_handle,anchors.target_handle].join('|')
 }
 const flowGroups=new Map<string,Flow[]>()
 for(const flow of effectiveFlows){
   if(!allVMs.some(v=>v.id===flow.source_id)||!allVMs.some(v=>v.id===flow.target_id))continue
   const key=flowGroupKey(flow)
   flowGroups.set(key,[...(flowGroups.get(key)||[]),flow])
 }
 const selectableFlows=effectiveFlows.filter(flow=>allVMs.some(vm=>vm.id===flow.source_id)&&allVMs.some(vm=>vm.id===flow.target_id))
 const outOfScopeFlowCount=effectiveFlows.length-selectableFlows.length
 const selectedFlowId=selectedExistingFlowId||selectedDraftFlowId
 // The selected record is authoritative; visual edge grouping is derived
 // separately. Do not require a second list to unlock endpoint editing.
 const selectedFlow=effectiveFlows.find(flow=>flow.id===selectedFlowId)
 const selectedFlowEndpoints=tool==='flow'&&selectedFlow?[selectedFlow.source_id,selectedFlow.target_id]:[]
 const cameraPaused=useCallback(()=>!selectedFlowEndpoints.length&&canvasInteractedRef.current,[selectedFlowEndpoints.length])
 const activeEdgeFlowIds=selectedFlow
   ? (flowGroups.get(flowGroupKey(selectedFlow))||[]).map(flow=>flow.id)
   : selectedEdgeFlowIds
 const relatedIds=new Set(inspectedId?[inspectedId,...effectiveFlows.filter(f=>f.source_id===inspectedId||f.target_id===inspectedId).flatMap(f=>[f.source_id,f.target_id])]:[])
 const canvasPoint=(x:number,y:number)=>{
   const box=boardCanvasRef.current?.getBoundingClientRect()
   return {x:x-(box?.left||0),y:y-(box?.top||0)}
 }
 const vmElement=(id:string)=>[...(boardCanvasRef.current?.querySelectorAll<HTMLElement>('.react-flow__node-boardComponent')||[])]
   .find(node=>node.dataset.id===id)
 const findDropTarget=(at:{x:number;y:number},exclude:string, end:FlowEnd='target')=>{
   const candidates=[...(boardCanvasRef.current?.querySelectorAll<HTMLElement>('.react-flow__node-boardComponent')||[])]
     .filter(node=>node.dataset.id&&node.dataset.id!==exclude)
   const near=(rect:DOMRect,margin:number)=>at.x>=rect.left-margin&&at.x<=rect.right+margin&&at.y>=rect.top-margin&&at.y<=rect.bottom+margin
   const byHandle=candidates.map(node=>({node,nearest:closestVisiblePort(node,at,end,28)}))
     .filter(x=>x.nearest).sort((a,b)=>a.nearest!.distance-b.nearest!.distance)[0]
   const target=byHandle?.node||candidates.find(node=>near(node.getBoundingClientRect(),8))
   if(!target||!target.dataset.id)return null
   const nearest=closestVisiblePort(target,at,end)
   return nearest?{targetId:target.dataset.id,targetHandle:nearest.id}:null
 }
 const beginFlowPointer=(id:string,handle:string,event:React.PointerEvent<HTMLDivElement>)=>{
   if(tool!=='flow'||event.button!==0)return
   event.stopPropagation();event.preventDefault()
   setCanvasInteracted(true);setPreferredSourceHandle(handle)
   // Use the true port location, even if the pointer is intercepted by the
   // canvas hit-test layer (React Flow's pane can sit over narrow top handles).
   const port=vmElement(id)?.querySelector<HTMLElement>('[data-anchor="'+handle+'"]')
   const bounds=(port||event.currentTarget).getBoundingClientRect()
   const point=canvasPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2)
   flowGesture.current={sourceId:id,sourceHandle:handle,start:point}
   setFlowGhost({start:point,end:point})
   event.currentTarget.setPointerCapture(event.pointerId)
 }
 const moveFlowPointer=(event:React.PointerEvent<HTMLDivElement>)=>{
   const gesture=flowGesture.current
   if(!gesture)return
   event.stopPropagation()
   setFlowGhost({start:gesture.start,end:canvasPoint(event.clientX,event.clientY)})
 }
 const finishFlowAt=(at:{x:number;y:number})=>{
   const gesture=flowGesture.current
   if(!gesture)return
   const result=findDropTarget(at,gesture.sourceId)
   flowGesture.current=null;setFlowGhost(null)
   if(result){
     stageDirectedFlow(gesture.sourceId,result.targetId,{source_handle:gesture.sourceHandle,target_handle:result.targetHandle})
   }else{
     setFrom(gesture.sourceId);setTo('')
     setLayoutMessage('Точка выхода выбрана. Нажмите на другую ВМ или протяните стрелку к одной из её восьми точек.')
   }
 }
 const endFlowPointer=(event:React.PointerEvent<HTMLDivElement>)=>{
   if(!flowGesture.current)return
   event.stopPropagation()
   if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)
   finishFlowAt({x:event.clientX,y:event.clientY})
 }
 const beginReattach=(flowId:string,end:FlowEnd,event:React.PointerEvent<HTMLElement>)=>{
   if(event.button!==0)return
   const flow=effectiveFlows.find(f=>f.id===flowId)
   if(!flow)return
   event.stopPropagation();event.preventDefault()
   retargetGesture.current={flowId,end}
   setCanvasInteracted(true)
   const grip=boardCanvasRef.current?.querySelector<HTMLElement>('.boardEndpointGrip[data-flow-end="'+end+'"]')
   const box=(grip||event.currentTarget).getBoundingClientRect()
   const point=canvasPoint(box.left+box.width/2,box.top+box.height/2)
   setFlowGhost({start:point,end:point})
   event.currentTarget.setPointerCapture(event.pointerId)
 }
 const moveReattach=(event:React.PointerEvent<HTMLElement>)=>{
   if(!retargetGesture.current)return
   event.stopPropagation()
   setFlowGhost(previous=>previous?{...previous,end:canvasPoint(event.clientX,event.clientY)}:null)
 }
 const finishReattachAt=(at:{x:number;y:number})=>{
   const gesture=retargetGesture.current
   if(!gesture)return
   retargetGesture.current=null;setFlowGhost(null)
   const flow=effectiveFlows.find(f=>f.id===gesture.flowId)
   if(!flow)return
   const drop=findDropTarget(at,'',gesture.end)
   if(!drop){setLayoutMessage('Перетащите маркер на точку подключения компонента.');return}
   const movingSource=gesture.end==='source'
   const sourceId=movingSource?drop.targetId:flow.source_id
   const targetId=movingSource?flow.target_id:drop.targetId
   if(sourceId===targetId){setLayoutMessage('У потока должны быть разные источник и получатель.');return}
   const current=portsForFlow(flow)
   const pair={...current,[movingSource?'source_handle':'target_handle']:drop.targetHandle}
   const endpointsChanged=sourceId!==flow.source_id||targetId!==flow.target_id
   if(endpointsChanged||pair.source_handle!==current.source_handle||pair.target_handle!==current.target_handle)recordUndo()
   if(endpointsChanged){
     const draft=changes.find(c=>c.action==='create_flow'&&c.id===flow.id)
     if(draft){
       setChanges(previous=>[...previous.filter(c=>c!==draft),{...draft,source_id:sourceId,target_id:targetId}])
       setPreview(null);setReviewOpen(true)
     }else{
       const original=flows.find(f=>f.id===flow.id)
       if(!original)return
       stageExistingFlowEdit(original,flowValues(flow),sourceId,targetId,false)
     }
     setFrom(sourceId);setTo(targetId)
   }else if(pair.source_handle===current.source_handle&&pair.target_handle===current.target_handle)return
   setFlowAnchors(previous=>({...previous,[gesture.flowId]:pair}))
   // A changed source/target is a reviewed flow transaction; standalone
   // layout dirtiness applies only to a moved handle on unchanged endpoints.
   if(!endpointsChanged)setLayoutDirty(true)
   setLayoutMessage(endpointsChanged
     ?'Подключение изменено на схеме. Проверьте и подтвердите черновик.'
     :'Точка подключения стрелки изменена. Нажмите «Сохранить», чтобы сохранить расположение концов в схеме.')
   setError('')
 }
 const endReattach=(event:React.PointerEvent<HTMLElement>)=>{
   if(!retargetGesture.current)return
   event.stopPropagation()
   if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId)
   finishReattachAt({x:event.clientX,y:event.clientY})
 }

 // React Flow's pane, the handle and the edge label can each take pointer
 // capture. A document-level listener guarantees mouseup is observed even
 // when it lands on another handle or outside the original React component.
 // Capture the start before React Flow receives pointerdown, too.
 // Labels on short edges can sit inside the enlarged port hit areas.
 // Let a real click on a label select the edge in every event fallback.
 const isFlowLabelTarget=(target:EventTarget|null)=>
   target instanceof Element&&Boolean(target.closest('.boardSelectableEdgeLabel'))
 const suppressFlowClickUntil=useRef(0)
 useEffect(()=>{
   if(tool!=='flow')return
   const canvas=boardCanvasRef.current
   if(!canvas)return
   const center=(element:HTMLElement)=>{
     const rect=element.getBoundingClientRect()
     return {x:rect.left+rect.width/2,y:rect.top+rect.height/2}
   }
   const nearest=(selector:string,point:{x:number;y:number})=>
     [...canvas.querySelectorAll<HTMLElement>(selector)]
       .map(el=>({el,distance:Math.hypot(center(el).x-point.x,center(el).y-point.y)}))
       .sort((a,b)=>a.distance-b.distance)[0]
   const active=()=>Boolean(flowGesture.current||retargetGesture.current)
   const onDown=(event:PointerEvent)=>{
     if(event.button!==0||active())return
     // A fresh primary press is a new intent, not the compatibility click
     // from the previous drag. Fast selection after a save must not be eaten.
     suppressFlowClickUntil.current=0
     if(isFlowLabelTarget(event.target))return
     const bounds=canvas.getBoundingClientRect()
     const at={x:event.clientX,y:event.clientY}
     if(at.x<bounds.left||at.x>bounds.right||at.y<bounds.top||at.y>bounds.bottom)return
     const selected=selectedExistingFlowId||selectedDraftFlowId
     if(selected){
       const grip=nearest('.boardEndpointGrip',at)
       const end=grip?.el.dataset.flowEnd
       const flow=effectiveFlows.find(f=>f.id===selected)
       if(grip&&grip.distance<=21&&flow&&(end==='source'||end==='target')){
         event.preventDefault();event.stopPropagation()
         retargetGesture.current={flowId:selected,end}
         setCanvasInteracted(true)
         const point=center(grip.el)
         setFlowGhost({start:canvasPoint(point.x,point.y),end:canvasPoint(point.x,point.y)})
         return
       }
     }
     const source=nearest('.react-flow__node-boardComponent .flowPortSource.boardConnectionHandleActive',at)
     const node=source?.el.closest<HTMLElement>('.react-flow__node-boardComponent')
     const anchor=source?.el.dataset.anchor
     if(!source||source.distance>21||!node?.dataset.id||!anchor)return
     event.preventDefault();event.stopPropagation()
     const point=center(source.el)
     flowGesture.current={sourceId:node.dataset.id,sourceHandle:anchor,start:canvasPoint(point.x,point.y)}
     setPreferredSourceHandle(anchor);setCanvasInteracted(true)
     setFlowGhost({start:canvasPoint(point.x,point.y),end:canvasPoint(point.x,point.y)})
   }
   const onMove=(event:PointerEvent|MouseEvent)=>{
     if(!active())return
     event.preventDefault();event.stopPropagation()
     setFlowGhost(previous=>previous?{...previous,end:canvasPoint(event.clientX,event.clientY)}:null)
   }
   const onUp=(event:PointerEvent|MouseEvent)=>{
     if(!active())return
     event.preventDefault();event.stopPropagation()
     // Do not turn the synthetic click following a drag into a new source selection.
     suppressFlowClickUntil.current=Date.now()+300
     const at={x:event.clientX,y:event.clientY}
     if(retargetGesture.current)finishReattachAt(at)
     else finishFlowAt(at)
   }
   const onCancel=()=>{
     if(!active())return
     flowGesture.current=null;retargetGesture.current=null;setFlowGhost(null)
     setLayoutMessage('Жест подключения прерван. Повторите перетаскивание.')
   }
   const onClick=(event:MouseEvent)=>{
     // Keyboard activation (detail 0) is independent of pointer gestures.
     if(event.detail===0||Date.now()>suppressFlowClickUntil.current)return
     if(canvas.contains(event.target as HTMLElement)){event.preventDefault();event.stopPropagation()}
   }
   document.addEventListener('pointerdown',onDown,true)
   document.addEventListener('pointermove',onMove,true)
   document.addEventListener('pointerup',onUp,true)
   document.addEventListener('pointercancel',onCancel,true)
   document.addEventListener('mousemove',onMove,true)
   document.addEventListener('mouseup',onUp,true)
   document.addEventListener('click',onClick,true)
   return ()=>{
     document.removeEventListener('pointerdown',onDown,true)
     document.removeEventListener('pointermove',onMove,true)
     document.removeEventListener('pointerup',onUp,true)
     document.removeEventListener('pointercancel',onCancel,true)
     document.removeEventListener('mousemove',onMove,true)
     document.removeEventListener('mouseup',onUp,true)
     document.removeEventListener('click',onClick,true)
   }
 },[tool,systemId,selectedExistingFlowId,selectedDraftFlowId,flows,changes,flowAnchors])
 const selectFlowComponent=(id:string)=>{
   if(selectedFlow||activeEdgeFlowIds.length){
     setLayoutMessage(selectedFlow?'Поток выбран. Перетащите маркер или измените подключение справа.':'Выберите поток в правой панели или нажмите «Новый поток».')
     return
   }
   setInspectedId(null);setInspectedNetworkId(null);setFocusDependencies(false)
   if(!from||to||from===id){
     setFrom(id);setTo('');setSelectedDraftFlowId('')
     setLayoutMessage('Выберите получателя потока.')
   }else stageDirectedFlow(from,id,preferredSourceHandle?{...automaticPorts(from,id),source_handle:preferredSourceHandle}:undefined)
 }
 const displayedNodes=graphNodes.map(n=>({...n,
   draggable:editReady&&!n.id.startsWith('network:')&&tool==='move',
   data:n.id.startsWith('network:')?n.data:{...n.data,flowMode:tool==='flow',
     onDirectClick:()=>selectFlowComponent(n.id),
     onInspectClick:tool==='move'?()=>openPassport(n.id):undefined,
     onStartFlow:(handle:string,event:React.PointerEvent<HTMLDivElement>)=>beginFlowPointer(n.id,handle,event),
     onMoveFlow:moveFlowPointer,onFinishFlow:endFlowPointer},
   style:{...n.style,
    border:((tool==='flow'&&(n.id===from||n.id===to))||(tool==='move'&&n.id===inspectedId))?'2px solid #2563eb':n.style?.border,
    background:((tool==='flow'&&(n.id===from||n.id===to))||(tool==='move'&&n.id===inspectedId))?'#eff6ff':n.style?.background,
    opacity:focusDependencies&&inspectedId&&!n.id.startsWith('network:')&&!relatedIds.has(n.id)?0.22:1
   }}))
 const inspectedVM=allVMs.find(v=>v.id===inspectedId)
 const inspectedNetwork=allNetworks.find(n=>n.id===inspectedNetworkId)
 function openPassport(id:string){
   setDockCollapsed(false);
   const vm=allVMs.find(v=>v.id===id);if(!vm)return;setInspectedId(id);setEditingPassport(false);setPassportDraft({name:vm.name,description:vm.description||'',purpose:String(vm.details?.purpose||''),environment:String(vm.details?.environment||'')})}
 const stagePassport=()=>{if(!inspectedVM||!passportDraft.name.trim())return;recordUndo();const details_patch:Record<string,string>={purpose:passportDraft.purpose,environment:passportDraft.environment};const previous_details:Record<string,unknown>={purpose:inspectedVM.details?.purpose??null,environment:inspectedVM.details?.environment??null};addChange({action:'update_vm',id:inspectedVM.id,system_id:systemId,name:passportDraft.name.trim(),description:passportDraft.description,previous_name:inspectedVM.name,previous_description:inspectedVM.description||'',details_patch,previous_details});setEditingPassport(false);setInspectedId(null);setFocusDependencies(false);setReviewOpen(true)}

 const inspectedFlows=effectiveFlows.filter(f=>f.source_id===inspectedId||f.target_id===inspectedId)
 const selectCanvasEdge=(source:string,target:string,ids:string[])=>{
   if(tool==='flow'&&ids.length===1&&ids[0]===selectedExistingFlowId)return
   leaveExistingFlow(()=>{
     setInspectedId(null);setInspectedNetworkId(null);setFocusDependencies(false)
     setTool('flow');setFrom(source);setTo(target);setSelectedEdgeFlowIds(ids)
     if(ids.length===1)applyFlowSelection(ids[0]);else{setSelectedDraftFlowId('');setSelectedExistingFlowId('');setLayoutMessage('На линии '+ids.length+' отдельных потоков. Выберите конкретный поток справа, чтобы изменить только его подключение.')}
   })
 }
 const edges=Array.from(flowGroups.entries()).map(([pair,list])=>{
   const first=list[0]
   const protocolLabel=[first.protocol,first.port].filter(Boolean).join(':')
  const fullCaption=list.length>1?flowCountLabel(list.length):(first.name.trim()||protocolLabel||'Поток')
  const caption=fullCaption.length>34?fullCaption.slice(0,33)+'…':fullCaption
   const anchor=portsForFlow(first)
   const selectedForReattach=tool==='flow'&&selectedFlow&&list.some(flow=>flow.id===selectedFlow.id)
   return {id:'flow-pair:'+pair,source:first.source_id,target:first.target_id,
     sourceHandle:anchor.source_handle,targetHandle:anchor.target_handle,
     type:'obstacle-aware',animated:false,
     style:{stroke:list.some(f=>changes.some(c=>c.id===f.id&&(c.action==='create_flow'||c.action==='update_flow')))?'#176bc1':'#369279',strokeWidth:activeEdgeFlowIds.some(id=>list.some(f=>f.id===id))?3.2:inspectedId&&(first.source_id===inspectedId||first.target_id===inspectedId)?3:1.8,opacity:focusDependencies&&inspectedId&&first.source_id!==inspectedId&&first.target_id!==inspectedId?0.16:1},
     markerEnd:{type:MarkerType.ArrowClosed,width:13,height:13,color:list.some(f=>changes.some(c=>c.id===f.id&&(c.action==='create_flow'||c.action==='update_flow')))?'#176bc1':'#369279'},
     label:caption,
     labelStyle:{fontSize:11,fontWeight:600},labelBgStyle:{fill:'#ffffff',fillOpacity:0.95},labelBgPadding:[7,4] as [number,number],
     data:{reciprocal:effectiveFlows.some(f=>f.source_id===first.target_id&&f.target_id===first.source_id),
       flowIds:list.map(f=>f.id),caption,fullCaption,
       onSelect:()=>selectCanvasEdge(first.source_id,first.target_id,list.map(f=>f.id)),
       onContextMenu:(event:React.MouseEvent)=>openContextMenu(event,'flow',list.length===1?first.id:'',list.map(f=>f.id)),
       ...(selectedForReattach?{endpointEditor:{
         onBegin:(end:FlowEnd,event:React.PointerEvent<HTMLButtonElement>)=>beginReattach(selectedFlow.id,end,event),
         onMove:(event:React.PointerEvent<HTMLButtonElement>)=>moveReattach(event),
         onEnd:(event:React.PointerEvent<HTMLButtonElement>)=>endReattach(event)
       }}:{})}
   }
 })
 const addChange=(c:Change)=>{setChanges(previous=>[...previous,c]);setPreview(null);setError('')}
 const groupingTarget= pendingGrouping?.to?visibleRects.find(r=>'network:'+r.id===pendingGrouping.to):undefined
 const groupingVM=pendingGrouping&&!pendingGrouping.id.startsWith('network:')?allVMs.find(v=>v.id===pendingGrouping.id):undefined
 const confirmGrouping=()=>{
   if(!pendingGrouping)return
   const change=pendingGrouping
   if(change.to&&groupingTarget?.kind==='vlan'&&groupingVM&&nicForGrouping==='new'){
     const label=newNicName.trim()
     const existing=interfaces.filter(n=>n.item_id===groupingVM.id)
     const pending=changes.filter(c=>c.action==='create_interface'&&c.item_id===groupingVM.id)
     if(!label||existing.some(n=>n.name===label)||pending.some(n=>n.interface_name===label)){
       setError('Имя нового сетевого интерфейса должно быть непустым и уникальным для ВМ.')
       return
     }
     addChange({action:'create_interface',id:makeId(),item_id:groupingVM.id,
       interface_name:label,network_id:groupingTarget.id,network_field:'vlan_id'})
   }else if(change.to&&groupingTarget?.kind==='vlan'&&groupingVM&&nicForGrouping){
     const nic=interfaces.find(n=>n.id===nicForGrouping&&n.item_id===groupingVM.id)
     if(!nic){setError('Указанный сетевой интерфейс не найден.');return}
     setChanges(prev=>[...prev.filter(c=>!(c.action==='move_interface'&&c.interface_id===nic.id&&c.network_field==='vlan_id')),
       {action:'move_interface',interface_id:nic.id,network_id:groupingTarget.id,
        previous_network_id:nic.vlan_id,network_field:'vlan_id'}])
     setPreview(null)
   }
   setParents(prev=>{
     const next={...prev}
     if(change.to)next[change.id]=change.to
     else delete next[change.id]
     return next
   })
   setLayoutDirty(true)
   dragHistoryRecorded.current=false
   setPendingGrouping(null);setNicForGrouping('')
   setLayoutMessage(change.to
     ?'Архитектурная вложенность подтверждена. Сохраните схему. Технические связи изменяются только отдельной согласованной операцией.'
     :'Объект выведен из группы. Сохраните схему; реальные сетевые интерфейсы не изменены.')
 }
 const cancelGrouping=()=>{
   const snapshot=pendingGrouping?.snapshot
   if(snapshot){
     if(dragHistoryRecorded.current){setUndoStack(stack=>stack.slice(0,-1));dragHistoryRecorded.current=false}
     setRectangles(snapshot.rects)
     setNodes(snapshot.nodes)
     setLayoutDirty(snapshot.dirty)
     for(const node of snapshot.nodes)onPositionChange?.(node)
   }
   setPendingGrouping(null);setNicForGrouping('');setError('')
   setLayoutMessage('Перемещение и изменение вложенности отменены.')
 }
 const moveNode=(node:Node)=>{
   if(node.id.startsWith('network:')){
     const id=node.id.slice('network:'.length)
     setRectangles(previous=>previous.map(rect=>rect.id===id?{...rect,x:node.position.x,y:node.position.y}:rect))
   }else onPositionChange?.(node)
   setLayoutDirty(true)
   setLayoutMessage('Расположение изменено. Если объект перенесён через границу зоны, подтвердите архитектурную связь. Технические интерфейсы не меняются без отдельного согласия.')
   setError('')
 }
 const addVM=(point?:{x:number;y:number})=>{
   if(!name.trim())return setError('Введите имя новой ВМ.')
   recordUndo()
   const id=makeId()
   // Place successive additions into free grid slots rather than over existing cards.
   const occupied=nodes.filter(existing=>!existing.id.startsWith('network:'))
   const defaultPosition=(()=>{
     for(let index=0;index<Math.max(24,occupied.length+24);index++){
       const candidate={x:90+(index%4)*280,y:100+Math.floor(index/4)*175}
       if(occupied.every(existing=>Math.abs(existing.position.x-candidate.x)>=220||Math.abs(existing.position.y-candidate.y)>=120))return candidate
     }
     return {x:90,y:100+Math.ceil(occupied.length/4)*175}
   })()
   const node:Node={id,type:'boardComponent',position:point||defaultPosition,sourcePosition:Position.Bottom,targetPosition:Position.Top,data:{label:<DiagramNodeLabel name={name.trim()} kind="vm" subtitle={ownerName} detail="ВМ · Черновик"/>,flowMode:tool==='flow'},style:diagramCardStyle({border:'1px dashed #2674bf'})}
   addChange({action:'create_vm',id,system_id:systemId,name:name.trim(),kind:'vm'})
   setNodes(previous=>[...previous,node])
   onPositionChange?.(node)
   setLayoutDirty(true);setLayoutMessage('')
   // New VM placed in an existing zone must be explicitly confirmed as a child.
   const center={x:node.position.x+100,y:node.position.y+45}
   const candidates=visibleRects.filter(r=>rectContains(r,center)).sort((a,b)=>a.width*a.height-b.width*b.height)
   if(candidates.length){
     setPendingGrouping({id,name:name.trim(),from:null,to:'network:'+candidates[0].id,newlyCreated:true})
     setNicForGrouping('');setNewNicName('eth0')
   }
   setName('');setTool('move');setReviewOpen(true)
 }
 const stageDirectedFlow=(source:string,target:string,anchors?:FlowPortPair,recordHistory=true)=>{
   setSelectedEdgeFlowIds([]);setSelectedExistingFlowId('')
   if(!source||!target||source===target){setError('Выберите два разных компонента для направления потока.');return}
   if(flowPortError(port)){setError(flowPortError(port));return}
   if(!allVMs.some(vm=>vm.id===source)||!allVMs.some(vm=>vm.id===target)){setError('Источник или получатель отсутствует на схеме.');return}
   if(recordHistory)recordUndo()
   const id=makeId()
   // Store a chosen entry and exit immediately in the local layout draft.
   setFlowAnchors(previous=>({...previous,[id]:anchors||automaticPorts(source,target)}))
   setPreferredSourceHandle('')
   const sourceName=allVMs.find(vm=>vm.id===source)?.name||'Источник'
   const targetName=allVMs.find(vm=>vm.id===target)?.name||'Получатель'
   addChange({action:'create_flow',id,source_id:source,target_id:target,
     name:sourceName+' → '+targetName,protocol:protocol.trim(),port:port.trim(),security})
   // A new draft must be selectable exactly like an existing registry flow.
   // Without this, selectedFlow stays undefined and no endpoint grips render.
   setSelectedEdgeFlowIds([id]);setSelectedDraftFlowId(id);setFrom(source);setTo(target);setReviewOpen(true);setLayoutMessage('Поток добавлен. Сохраните изменения.')
 }
 const addFlow=()=>{
   if(!from||!to||from===to)return setError('Выберите разные исходный и целевой компоненты.')
   const source=direction==='reverse'?to:from,target=direction==='reverse'?from:to
   stageDirectedFlow(source,target)
   // One bidirectional user action stages two flows but creates one undo step.
   if(direction==='both')stageDirectedFlow(target,source,undefined,false)
 }
 const flowValues=(flow:Flow):FlowValues=>({
   name:flow.name,protocol:flow.protocol,port:flow.port,security:flow.security,
   data_description:flow.data_description,schedule:flow.schedule,verification:flow.verification
 })
 const selectedExistingFlow=flows.find(f=>f.id===selectedExistingFlowId)
 const selectedEffectiveFlow=effectiveSavedFlows.find(f=>f.id===selectedExistingFlowId)
 const selectedExistingChange=changes.find(c=>c.action==='update_flow'&&c.id===selectedExistingFlowId)
 const startNewFlow=()=>{
   setSelectedDraftFlowId('');setSelectedExistingFlowId('');setSelectedEdgeFlowIds([])
   setFrom('');setTo('');setDirection('forward');setProtocol('');setPort('');setSecurity('unknown')
   setPreferredSourceHandle('');setLayoutMessage('');setError('')
 }
 const selectFlowInDock=(id:string)=>{
   if(tool==='flow'&&id===selectedExistingFlowId)return
   leaveExistingFlow(()=>applyFlowSelection(id))
 }
 const applyFlowSelection=(id:string)=>{
   setDockCollapsed(false)
   const draft=changes.find(c=>c.action==='create_flow'&&c.id===id)
   const stored=effectiveSavedFlows.find(f=>f.id===id)
   if(!draft&&!stored){setError('Поток больше не найден. Обновите схему.');return}
   setTool('flow');setError('');setInspectedId(null);setInspectedNetworkId(null);setFocusDependencies(false)
   // Always synchronize the selected record with the painted edge, including
   // selection from grouped-flow lists and the VM inspector.
   setSelectedEdgeFlowIds([id])
   if(draft){setSelectedDraftFlowId(id);setSelectedExistingFlowId('')}
   else{setSelectedExistingFlowId(id);setSelectedDraftFlowId('')}
   const flow=draft||stored!
   setFrom(flow.source_id||'');setTo(flow.target_id||'')
 }
 const stageExistingFlowEdit=(original:Flow,next:FlowValues,sourceId:string,targetId:string,recordHistory=true)=>{
   const oldSource=allVMs.find(vm=>vm.id===original.source_id)?.name
   const oldTarget=allVMs.find(vm=>vm.id===original.target_id)?.name
   const newSource=allVMs.find(vm=>vm.id===sourceId)?.name
   const newTarget=allVMs.find(vm=>vm.id===targetId)?.name
   // Rename only automatically generated endpoint captions; never overwrite a custom title.
   const generated=oldSource&&oldTarget&&original.name===oldSource+' → '+oldTarget
   const resolvedNext={...next,name:generated&&next.name===original.name&&newSource&&newTarget?newSource+' → '+newTarget:next.name}
   const before=flowValues(original)
   const endpointsChanged=sourceId!==original.source_id||targetId!==original.target_id
   const hasChanges=endpointsChanged||Object.keys(before).some(key=>before[key as keyof FlowValues]!==resolvedNext[key as keyof FlowValues])
   const remaining=changes.filter(c=>!(c.action==='update_flow'&&c.id===original.id))
   if(recordHistory&&(hasChanges||remaining.length!==changes.length))recordUndo()
   setChanges(hasChanges?[...remaining,{
     action:'update_flow',id:original.id,source_id:sourceId,target_id:targetId,
     previous_source_id:original.source_id,previous_target_id:original.target_id,
     ...resolvedNext,previous_flow:before
   }]:remaining)
   setPreview(null);setError('');setReviewOpen(hasChanges||remaining.length>0)
   setLayoutMessage(demoMode?'Изменение потока добавлено в локальный черновик.':'Проверьте изменения потока и подтвердите запись в журнал.')
 }
 const reassignDraftFlow=()=>{
   if(!selectedFlow||!from||!to||from===to){
     setError('Выберите разные ВМ-источник и ВМ-получатель.');return
   }
   if(from===selectedFlow.source_id&&to===selectedFlow.target_id)return
   if(!allVMs.some(vm=>vm.id===from)||!allVMs.some(vm=>vm.id===to)){
     setError('Источник или получатель отсутствует на открытой схеме.');return
   }
   const draft=changes.find(c=>c.action==='create_flow'&&c.id===selectedFlow.id)
   if(!draft)return
   recordUndo()
   setChanges(previous=>previous.map(c=>c.action==='create_flow'&&c.id===draft.id?{...c,source_id:from,target_id:to}:c))
   setPreview(null);setReviewOpen(true)
   setSelectedEdgeFlowIds([selectedFlow.id])
   setFlowAnchors(previous=>({...previous,[selectedFlow.id]:automaticPorts(from,to)}))
   setLayoutMessage('Новое подключение потока добавлено в черновик.')
   setError('')
 }
 const discardExistingFlowEdit=()=>{
   if(!selectedExistingFlow)return
   const id=selectedExistingFlow.id
   recordUndo()
   if(selectedEffectiveFlow&&(selectedExistingFlow.source_id!==selectedEffectiveFlow.source_id||selectedExistingFlow.target_id!==selectedEffectiveFlow.target_id)){
     setFlowAnchors(previous=>{
       const next={...previous}
       const saved=persistedFlowAnchors.current[id]
       if(saved)next[id]=saved
       else delete next[id]
       return next
     })
   }
   setFrom(selectedExistingFlow.source_id);setTo(selectedExistingFlow.target_id)
   const remaining=changes.filter(c=>!(c.action==='update_flow'&&c.id===id))
   setChanges(remaining);setPreview(null);setReviewOpen(remaining.length>0)
   setLayoutMessage('Правка потока удалена из черновика.')
 }
 const selectedDraftFlow=changes.find(c=>c.action==='create_flow'&&c.id===selectedDraftFlowId)
 const updateSelectedDraftFlow=(patch:Partial<Change>)=>{
   if(!selectedDraftFlowId)return
   recordUndo()
   setChanges(previous=>previous.map(c=>c.action==='create_flow'&&c.id===selectedDraftFlowId?{...c,...patch}:c))
   setPreview(null)
 }
 const addNetwork=(start:{x:number;y:number},end:{x:number;y:number})=>{
   if(!name.trim()){setError('Заполните обязательное поле «Название сети» справа, затем нарисуйте контейнер.');networkNameInput.current?.focus();return}
   const x=Math.min(start.x,end.x),y=Math.min(start.y,end.y)
   const width=Math.abs(end.x-start.x),height=Math.abs(end.y-start.y)
   if(width<140||height<90){setError('Контейнер слишком мал: растяните минимум 140 × 90 или просто нажмите на холст для стандартного размера.');return}
   if(kind==='vrf'&&visibleRects.some(r=>r.kind==='vrf'&&rectContains(r,{x:x+width/2,y:y+height/2}))){
     setError('VRF нельзя создавать внутри другой VRF. Разместите её отдельно; VLAN внутри VRF допускается.')
     return
   }
   recordUndo()
   const id=makeId()
   const rect:Rect={id,name:name.trim(),kind,x,y,width,height}
   setRectangles(prev=>[...prev,rect])
   // A visual rectangle is not evidence of an L2/L3 attachment. In particular,
   // drawing a VLAN inside a VRF (or over a not-yet-persisted VM) must not
   // automatically create duplicate eth0 NICs or silently change routing.
   // Membership is a separate reviewed operation when the user explicitly
   // moves a concrete VM/interface into a network or edits the NIC.
   setChanges(previous=>[...previous,{action:'create_network',id,name:name.trim(),kind}])
   const candidates=visibleRects.filter(r=>permittedParent(kind,r.kind)&&rectFullyInside(r,rect)).sort((a,b)=>a.width*a.height-b.width*b.height)
   if(candidates.length){
     setPendingGrouping({id:'network:'+id,name:name.trim(),from:null,to:'network:'+candidates[0].id,newlyCreated:true})
     setNicForGrouping('')
   }
   setLayoutDirty(true);setLayoutMessage('')
   setPreview(null)
   setError('Контейнер добавлен в черновик. Размещение ВМ или VLAN внутри него не меняет автоматически сетевые интерфейсы. Подтвердите сохранение сети.')
   setDrawing(null);setName('');setTool('move');setReviewOpen(true)
 }
 const handlePaneClick=(event:React.MouseEvent)=>{
   if(tool==='flow'&&selectedExistingFlow){closeExistingFlow();return}
   if(tool==='vm'){
     addVM(screenToFlowPosition({x:event.clientX,y:event.clientY}))
     return
   }
   if(tool==='note'){
     const pos=screenToFlowPosition({x:event.clientX,y:event.clientY})
     const id=makeId()
     setNotes(previous=>[...previous,{id,x:pos.x,y:pos.y,text:noteText.trim()||'Новая заметка'}])
     setSelectedNoteId(id);setLayoutDirty(true);setTool('move')
     setLayoutMessage('Заметка размещена. Для записи нажмите «Сохранить». Она будет видна только в редакторе.')
   }
 }
 const beginNetworkDrag=(event:React.PointerEvent<HTMLDivElement>)=>{
   if(event.button!==0)return
   if(!name.trim()){setError('Контейнер не создан: заполните обязательное поле «Название сети».');networkNameInput.current?.focus();return}
   const rect=event.currentTarget.getBoundingClientRect()
   networkStartPixel.current={x:event.clientX-rect.left,y:event.clientY-rect.top}
   networkStart.current=screenToFlowPosition({x:event.clientX,y:event.clientY})
   setDrawing(networkStart.current)
   setNetworkPreview({x:event.clientX-rect.left,y:event.clientY-rect.top,width:0,height:0})
   event.currentTarget.setPointerCapture(event.pointerId)
   setError('')
 }
 const moveNetworkDrag=(event:React.PointerEvent<HTMLDivElement>)=>{
   if(!networkStart.current||!networkPreview)return
   const rect=event.currentTarget.getBoundingClientRect()
   const x=event.clientX-rect.left,y=event.clientY-rect.top
   // Keep the first corner fixed while drawing, including when moving up and left.
   const origin=networkStartPixel.current
   if(origin)setNetworkPreview({x:Math.min(origin.x,x),y:Math.min(origin.y,y),width:Math.abs(x-origin.x),height:Math.abs(y-origin.y)})
 }
 const finishNetworkDrag=(event:React.PointerEvent<HTMLDivElement>)=>{
   const start=networkStart.current
   networkStart.current=null;networkStartPixel.current=null
   setNetworkPreview(null);setDrawing(null)
   if(!start){
     // Pointer-up finishes the browser's focus handling after pointer-down.
     // Restore focus to the required input after the failed draw gesture.
     if(!name.trim())requestAnimationFrame(()=>networkNameInput.current?.focus())
     return
   }
   const end=screenToFlowPosition({x:event.clientX,y:event.clientY})
   // Click adds a default rectangle; dragging uses the user-defined size.
   if(Math.hypot(end.x-start.x,end.y-start.y)<10){
     addNetwork(start,{x:start.x+540,y:start.y+340})
   }else{
     addNetwork(start,end)
   }
 }
 const cancelNetworkDrag=()=>{networkStart.current=null;networkStartPixel.current=null;setNetworkPreview(null);setDrawing(null)}
 // The visual layout is saved independently from technical changes.
 useEffect(()=>{
   let active=true
   // A late collection refresh must not replace already edited geometry.
   // During initial hydration, cards remain visible and passports clickable,
   // but movement and saving are disabled until stored positions are known.
   if(hydratedLayout.current&&layoutDirtyRef.current){setLayoutReady(true);return}
   setLayoutReady(false)
   setCameraReady(false)
   setLayoutDirty(false);setLayoutMessage('')
   void request<{positions:Record<string,Geometry>;flow_anchors?:Record<string,FlowPortPair>;notes?:BoardNote[]}>('/api/board/layout/'+systemId)
     .then(result=>{
       if(!active||!result.positions||(hydratedLayout.current&&layoutDirtyRef.current))return
       setNodes(previous=>previous.map(node=>{
         const position=result.positions[node.id]||savedPositions[node.id]
         return position?{...node,position:{x:position.x,y:position.y}}:node
       }))
       const persisted=Object.entries(result.positions)
         .filter(([id,geometry])=>id.startsWith('network:')&&networks.some(network=>network.id===id.slice(8))&&
           Number.isFinite(geometry.x)&&Number.isFinite(geometry.y)&&Number.isFinite(geometry.width)&&Number.isFinite(geometry.height))
         .map(([id,geometry])=>({id:id.slice(8),name:networks.find(network=>network.id===id.slice(8))!.name,
           kind:networks.find(network=>network.id===id.slice(8))!.kind,x:geometry.x,y:geometry.y,
           width:geometry.width!,height:geometry.height!}))
       setRectangles(previous=>{
         const ids=new Set(persisted.map(rect=>rect.id))
         return [...previous.filter(rect=>!ids.has(rect.id)),...persisted]
       })
       const loaded=Object.fromEntries(Object.entries(result.positions).filter(([,geometry])=>geometry.parent_id).map(([id,geometry])=>[id,geometry.parent_id!]))
       persistedParents.current=loaded
       setParents({...loaded,...(restoredDraft?.parents||{})})
       persistedNotes.current=result.notes||[]
       setNotes(result.notes||[])
       persistedFlowAnchors.current=result.flow_anchors||{}
       setFlowAnchors({...persistedFlowAnchors.current,...(restoredDraft?.flowAnchors||{})})
     }).catch(()=>{/* Browser positions remain the fallback. */})
     .finally(()=>{if(active){hydratedLayout.current=true;setLayoutReady(true)}})
   return ()=>{active=false}
 },[systemId,request,setNodes,networks,setLayoutDirty])

 const collectLayout=(extraVMIds:string[]=[],extraNetworkIds:string[]=[])=>{
   const vmIds=new Set([...items.map(item=>item.id),...extraVMIds])
   const networkIds=new Set([...networks.map(network=>network.id),...extraNetworkIds])
   return {
     ...Object.fromEntries(nodes.filter(node=>vmIds.has(node.id))
       .map(node=>[node.id,{x:node.position.x,y:node.position.y,...(parents[node.id]?{parent_id:parents[node.id]}:{})}])),
     ...Object.fromEntries(rectangles.filter(rect=>networkIds.has(rect.id))
       .map(rect=>['network:'+rect.id,{x:rect.x,y:rect.y,width:rect.width,height:rect.height,...(parents['network:'+rect.id]?{parent_id:parents['network:'+rect.id]}:{})}]))
   }
 }
 const collectFlowAnchors=(newFlowIds:string[]=[])=>{
   const known=new Set([...flows.map(f=>f.id),...newFlowIds])
   return Object.fromEntries(Object.entries(flowAnchors).filter(([id])=>known.has(id)))
 }
 const saveLayout=async()=>{
   if(layoutBusy||!layoutReady)return
   if(changes.length){
     setReviewOpen(true);setTool('move')
     if(demoMode)return
     setError('Есть несохранённые ВМ, VRF/VLAN или связи. Введите причину изменений в черновике, проверьте их и подтвердите запись в журнал. Сохранение только расположения не создаёт объекты.')
     return
   }
   if(demoMode){setLayoutMessage('Для сохранения расположения войдите по паролю.');return}
   setLayoutBusy(true);setLayoutMessage('');setError('')
   try{
     await request('/api/board/layout/'+systemId,{method:'PUT',body:JSON.stringify({positions:collectLayout(),flow_anchors:collectFlowAnchors(),notes})})
     persistedFlowAnchors.current=collectFlowAnchors()
     persistedNotes.current=notes.map(note=>({...note}))
     setLayoutDirty(false)
     setUndoStack([]);setRedoStack([]);resizeRecorded.current=null
     const hasStagedGeometry=changes.some(c=>c.action==='create_vm'||c.action==='create_network')
     setLayoutDirty(hasStagedGeometry)
     setLayoutMessage(hasStagedGeometry
       ?'Расположение существующих объектов сохранено в историю. Новые подтвердите в черновике.'
       :'Расположение схемы сохранено. Запись добавлена в историю.')
   }catch(e){setError('Не удалось сохранить расположение: '+String(e))}
   finally{setLayoutBusy(false)}
 }
 const discardDraft=()=>{
   setUndoStack([]);setRedoStack([]);resizeRecorded.current=null
   const stagedVMs=new Set(changes.filter(c=>c.action==='create_vm').map(c=>c.id))
   const stagedNetworks=new Set(changes.filter(c=>c.action==='create_network').map(c=>c.id))
   setNodes(previous=>previous.filter(node=>!stagedVMs.has(node.id)))
   setRectangles(previous=>previous.filter(rect=>!stagedNetworks.has(rect.id)))
   setChanges([]);setSelectedDraftFlowId('');setSelectedExistingFlowId('');setSelectedEdgeFlowIds([]);setPreview(null);setError('');setReviewOpen(false)
   setParents(persistedParents.current)
   setFlowAnchors(persistedFlowAnchors.current)
   setNotes(persistedNotes.current.map(note=>({...note})))
   setSelectedNoteId('')
   setPendingGrouping(null)
   setLayoutDirty(false)
   setLayoutMessage('Черновик изменений отменён. Несохранённые ВМ и сети удалены со схемы.')
 }
 const loadHistory=async(allSystems:boolean)=>{
   const currentRequest=++historyRequest.current
   setShowAllHistory(allSystems)
   setHistory([])
   setHistoryPending(true)
   setHistoryError(false)
   try{
     const query='/api/board/audit?limit=30&grouped=true'+(allSystems?'':'&system_id='+encodeURIComponent(systemId))
     const entries=await request<HistoryEntry[]>(query)
     if(currentRequest===historyRequest.current)setHistory(entries)
   }catch{
     if(currentRequest===historyRequest.current)setHistoryError(true)
   }finally{
     if(currentRequest===historyRequest.current)setHistoryPending(false)
   }
 }
 const openHistory=()=>{
   setShowHistory(true)
   void loadHistory(false)
 }
 const closeHistory=()=>{
   // An earlier tab's response must not replace the active list or reopen the dialog.
   historyRequest.current++
   historyDialogRef.current?.close()
   setShowHistory(false);setTool('move');setReviewOpen(changes.length>0)
 }
 const submitPreview=async()=>{
   if(demoMode)return
   if(!changes.length||reason.trim().length<3){setError('Добавьте изменения и укажите причину (минимум 3 символа).');return}
   setBusy(true);setError('')
   try{setPreview(await request<Preview>('/api/board/preview',{method:'POST',body:JSON.stringify({changes,reason})}))}
   catch(e){setError(String(e))}
   finally{setBusy(false)}
 }
 const commit=async()=>{
   if(demoMode||!preview)return
   setBusy(true);setError('')
   try{
     const committed=await request<{layout_receipt?:BoardLayoutReceipt}>('/api/board/commit',{method:'POST',body:JSON.stringify({changes,reason,layout_system_id:systemId})})
     setUndoStack([]);setRedoStack([]);resizeRecorded.current=null
     // Registry changes are committed. Handle geometry/refresh failures separately,
     // never as a failure of an already committed technical transaction.
     const newVMIds=changes.filter(c=>c.action==='create_vm').map(c=>c.id!).filter(Boolean)
     const newNetworkIds=changes.filter(c=>c.action==='create_network').map(c=>c.id!).filter(Boolean)
     const newFlowIds=changes.filter(c=>c.action==='create_flow').map(c=>c.id!).filter(Boolean)
     let warning=''
     try{
       await request('/api/board/layout/'+systemId,{method:'PUT',
         body:JSON.stringify({positions:collectLayout(newVMIds,newNetworkIds),flow_anchors:collectFlowAnchors(newFlowIds),notes,commit_receipt:committed?.layout_receipt})})
       persistedFlowAnchors.current=collectFlowAnchors(newFlowIds)
       persistedNotes.current=notes.map(note=>({...note}))
       setLayoutDirty(false);setLayoutMessage('Расположение ВМ, контейнеров и точки стрелок сохранены.')
     }catch(e){
       warning=' Расположение не удалось сохранить: '+String(e)
       setLayoutDirty(true)
     }
     try{await onCommitted()}catch(e){warning+=' Не удалось обновить данные: '+String(e)}
     // Replace draft card labels and dashed borders without reloading the page.
     const committedVMs=new Map(changes.filter(c=>(c.action==='create_vm'||c.action==='update_vm')&&c.id&&c.name).map(c=>[c.id!,c.name!]))
     if(committedVMs.size){
       setNodes(previous=>previous.map(node=>{
         const committedName=committedVMs.get(node.id)
         if(!committedName)return node
         const vm=allVMs.find(item=>item.id===node.id)
         return {...node,data:{...node.data,label:<DiagramNodeLabel name={committedName} kind={vm?.kind||'vm'} subtitle={ownerName} detail={vm?.description||'ВМ'}/>},style:diagramCardStyle({border:'1px solid #94a3b8'})}
       }))
     }
     setChanges([]);setSelectedDraftFlowId('');setSelectedExistingFlowId('');setSelectedEdgeFlowIds([]);setPreview(null);setReason('');setDrawing(null);setReviewOpen(false)
     if(warning)setError('Запись в реестр выполнена, но есть замечания.'+warning)
     else {setError('');setLayoutMessage('Изменения сохранены в реестре и журнале. Черновик закрыт.')}
     if(showHistory)void loadHistory(showAllHistory)
   }catch(e){setPreview(null);setError('Сохранение отклонено: '+String(e)+'. Обновите предварительный просмотр.')}
   finally{setBusy(false)}
 }
 const openContextMenu=(event:React.MouseEvent|MouseEvent,kind:'vm'|'network'|'flow'|'note'|'pane',id:string,flowIds?:string[])=>{
   event.preventDefault();event.stopPropagation()
   setContextMenu({kind,id,flowIds,x:Math.max(8,Math.min(event.clientX,window.innerWidth-328)),y:Math.max(8,Math.min(event.clientY,window.innerHeight-300))})
 }
 const blockersFor=(kind:'vm'|'network'|'flow'|'note'|'pane',id:string):string[]=>{
   if(kind==='vm')return [
     ...items.filter(item=>item.parent_id===id).map(item=>'Дочерний компонент: '+item.name),
     ...flows.filter(flow=>flow.source_id===id||flow.target_id===id).map(flow=>'Связанный поток: '+flow.name),
     ...changes.filter(change=>(change.action==='create_flow'||change.action==='update_flow')&&(change.source_id===id||change.target_id===id)).map(change=>'Поток в черновике: '+(change.name||change.id||'')),
     ...interfaces.filter(nic=>nic.item_id===id).map(nic=>'Интерфейс: '+nic.name)]
   if(kind==='network')return [
     ...interfaces.filter(nic=>nic.zone_id===id||nic.vlan_id===id||nic.vrf_id===id)
       .map(nic=>'Интерфейс '+nic.name+' · '+(allVMs.find(vm=>vm.id===nic.item_id)?.name||nic.item_id)),
     ...changes.filter(change=>change.action==='create_interface'&&change.network_id===id).map(change=>'Интерфейс в черновике: '+(change.interface_name||'')),
     ...Object.entries(parents).filter(([,parent])=>parent==='network:'+id)
       .map(([child])=>'Вложенный объект: '+(child.startsWith('network:')?allNetworks.find(net=>net.id===child.slice(8))?.name:allVMs.find(vm=>vm.id===child)?.name||child))]
   return []
 }
 const deleteCanvasObject=async(kind:'vm'|'network'|'flow'|'note'|'pane',id:string)=>{
   if(kind==='pane')return
   if(kind==='note'){
     recordUndo()
     setNotes(previous=>previous.filter(note=>note.id!==id));setSelectedNoteId('')
     setLayoutDirty(true);setContextMenu(null);setLayoutMessage('Заметка удалена. Для записи нажмите «Сохранить».');return
   }
   if(kind==='flow'&&changes.some(change=>change.action==='create_flow'&&change.id===id)){
     recordUndo()
     setChanges(previous=>previous.filter(change=>change.id!==id));setPreview(null)
     setFlowAnchors(previous=>{const next={...previous};delete next[id];return next})
     setSelectedDraftFlowId('');setSelectedEdgeFlowIds([]);setContextMenu(null);return
   }
   if(kind==='vm'&&changes.some(change=>change.action==='create_vm'&&change.id===id)){
     const pending=blockersFor(kind,id)
     if(pending.length){setError('Сначала удалите связи черновика: '+pending.join('; '));return}
     recordUndo()
     setChanges(previous=>previous.filter(change=>change.id!==id));setPreview(null)
     setNodes(previous=>previous.filter(node=>node.id!==id));setContextMenu(null);return
   }
   if(kind==='network'&&changes.some(change=>change.action==='create_network'&&change.id===id)){
     const pending=blockersFor(kind,id)
     if(pending.length){setError('Сначала удалите привязки и вложенные объекты черновика: '+pending.join('; '));return}
     recordUndo()
     setChanges(previous=>previous.filter(change=>change.id!==id));setPreview(null)
     setRectangles(previous=>previous.filter(rect=>rect.id!==id));setContextMenu(null);return
   }
   if(demoMode){setError('Для удаления войдите в систему.');return}
   if(changes.length||layoutDirty){setError('Перед удалением существующего объекта сохраните или отмените несохранённые изменения.');return}
   const blockers=blockersFor(kind,id)
   if(blockers.length){setError('Удаление заблокировано: '+blockers.join('; '));return}
   const label=kind==='vm'?items.find(item=>item.id===id)?.name:kind==='network'?networks.find(net=>net.id===id)?.name:flows.find(flow=>flow.id===id)?.name
   const warning=kind==='flow'?' Связанные атрибуты данных и участки маршрута также будут удалены.':''
   if(!window.confirm('Удалить «'+(label||id)+'»?'+warning+' Это действие нельзя отменить.'))return
   setDeleteBusy(true);setError('')
   try{
     await request((kind==='vm'?'/api/infra/':kind==='network'?'/api/networks/':'/api/flows/')+id,{method:'DELETE'})
     setUndoStack([]);setRedoStack([]);resizeRecorded.current=null
     setContextMenu(null);setSelectedExistingFlowId('');setSelectedDraftFlowId('');setSelectedEdgeFlowIds([])
     setInspectedId(null);setInspectedNetworkId(null)
     if(kind==='vm')setNodes(previous=>previous.filter(node=>node.id!==id))
     if(kind==='network')setRectangles(previous=>previous.filter(rect=>rect.id!==id))
     if(kind==='flow')setFlowAnchors(previous=>{const next={...previous};delete next[id];return next})
     try{await onCommitted()}catch(error){setError('Удалено, но список не обновился: '+String(error));return}
     setLayoutMessage('Удалён объект «'+(label||id)+'».')
   }catch(error){setError('Удаление не выполнено: '+String(error)+'. Проверьте зависимости и технические маршруты.')}
   finally{setDeleteBusy(false)}
 }
 return <section className="boardWorkspace" aria-label="Редактор архитектурной схемы" aria-busy={!editReady}>
   <div className={"boardEditorStage"+(dockCollapsed?" boardDockCollapsed":"")}>
        <div ref={boardCanvasRef} className="boardCanvas" data-active-graph="infrastructure-editor"
          onPointerDownCapture={event=>{
            setCanvasInteracted(true)
            if(tool==='move'&&event.button===0){
              const vm=(event.target as Element).closest<HTMLElement>('.react-flow__node-boardComponent')
              vmTap.current=vm?.dataset.id?{id:vm.dataset.id,x:event.clientX,y:event.clientY,moved:false}:null
            }else vmTap.current=null
            if(tool!=='flow'||event.button!==0||isFlowLabelTarget(event.target))return
            // Document capture may already have started this same gesture.
            if(flowGesture.current||retargetGesture.current)return
            const selectedFlowId=selectedExistingFlowId||selectedDraftFlowId
            const at={x:event.clientX,y:event.clientY}
            // The renderer places the yellow grips over an SVG label layer;
            // hit-testing by their geometry prevents the pane from receiving
            // the gesture when the visible grip's hitbox is clipped or covered.
            if(selectedFlowId){
              const grips=[...(boardCanvasRef.current?.querySelectorAll<HTMLElement>('.boardEndpointGrip')||[])]
                .map(el=>{const b=el.getBoundingClientRect();return {el,distance:Math.hypot(at.x-b.left-b.width/2,at.y-b.top-b.height/2)}})
                .sort((a,b)=>a.distance-b.distance)
              const closestGrip=grips[0]
              const end=closestGrip?.el.dataset.flowEnd
              if(closestGrip&&closestGrip.distance<=20&&(end==='source'||end==='target')){
                beginReattach(selectedFlowId,end,event)
                return
              }
            }
            // The top/side handles are on the card boundary. Their visible
            // circles can be obscured by React Flow's panning layer even when
            // a click appears to land on the port. Hit-test them by coordinates
            // before the pane handles pointerdown and starts dragging canvas.
            const targets=[...(boardCanvasRef.current?.querySelectorAll<HTMLElement>('.react-flow__node-boardComponent .flowPortSource.boardConnectionHandleActive')||[])]
              .map(el=>{const b=el.getBoundingClientRect();return {el,distance:Math.hypot(at.x-b.left-b.width/2,at.y-b.top-b.height/2)}})
              .sort((a,b)=>a.distance-b.distance)
            const closest=targets[0]
            const node=closest?.el.closest<HTMLElement>('.react-flow__node-boardComponent')
            const anchor=closest?.el.dataset.anchor
            if(closest&&closest.distance<=18&&node?.dataset.id&&anchor){
              beginFlowPointer(node.dataset.id,anchor,event)
            }
          }}
          onMouseDownCapture={event=>{
            if(tool!=='flow'||event.button!==0||isFlowLabelTarget(event.target))return
            if(flowGesture.current||retargetGesture.current){
              event.preventDefault();event.stopPropagation()
              return
            }
            // React Flow begins panning on mousedown rather than pointerdown.
            // Some browsers dispatch the compatibility mouse event on the
            // pane despite a hit on a visible port. Recover the gesture from
            // DOM anchor geometry and suppress the pane handler.
            const at={x:event.clientX,y:event.clientY}
            const sources=[...(boardCanvasRef.current?.querySelectorAll<HTMLElement>('.react-flow__node-boardComponent .flowPortSource.boardConnectionHandleActive')||[])]
              .map(el=>{const b=el.getBoundingClientRect();return {el,distance:Math.hypot(at.x-b.left-b.width/2,at.y-b.top-b.height/2)}})
              .sort((a,b)=>a.distance-b.distance)
            const selected=sources[0]
            const node=selected?.el.closest<HTMLElement>('.react-flow__node-boardComponent')
            const handle=selected?.el.dataset.anchor
            if(selected&&selected.distance<=24&&node?.dataset.id&&handle){
              event.preventDefault();event.stopPropagation()
              const box=selected.el.getBoundingClientRect()
              const point=canvasPoint(box.left+box.width/2,box.top+box.height/2)
              setPreferredSourceHandle(handle)
              flowGesture.current={sourceId:node.dataset.id,sourceHandle:handle,start:point}
              setFlowGhost({start:point,end:point})
            }
          }}
          onPointerMoveCapture={event=>{
            setCanvasInteracted(true)
            const tap=vmTap.current
            if(tap&&Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>5)tap.moved=true
            if(retargetGesture.current)moveReattach(event)
            else if(flowGesture.current)moveFlowPointer(event)
          }}
          onPointerUpCapture={event=>{
            const tap=vmTap.current;vmTap.current=null
            if(tool==='move'&&tap&&!tap.moved&&Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<=5){
              // The exact VM was captured at pointer-down. Saved layout can
              // move the card beneath a stationary pointer before pointer-up;
              // a short tap still belongs to that original component.
              openPassport(tap.id)
            }
            if(retargetGesture.current)endReattach(event)
            else if(flowGesture.current)endFlowPointer(event)
          }}
          onPointerCancelCapture={event=>{
            vmTap.current=null
            if(retargetGesture.current)endReattach(event)
            else if(flowGesture.current)endFlowPointer(event)
          }}><ReactFlow nodes={displayedNodes} edges={edges} panOnDrag={tool==='move'} nodeTypes={boardNodeTypes} edgeTypes={{reciprocal:ReciprocalEdge,'obstacle-aware':ObstacleAwareEdge}} onNodesChange={(updates:NodeChange[])=>{
  // React Flow is controlled: update rectangle geometry during the drag,
  // not only on drop, otherwise VRF/VLAN boxes appear stuck in place.
  const moved=new Map<string,{x:number;y:number}>()
  const noteMoves=new Map<string,{x:number;y:number}>()
  for(const change of updates)if(change.type==='position'&&change.position&&change.id.startsWith('note:'))noteMoves.set(change.id.slice(5),change.position)
  if(noteMoves.size){setNotes(previous=>previous.map(note=>noteMoves.has(note.id)?{...note,...noteMoves.get(note.id)!}:note));setLayoutDirty(true)}
  for(const change of updates){
    if(change.type==='position'&&change.position&&change.id.startsWith('network:')){
      moved.set(change.id.slice(8),change.position)
    }
  }
  if(moved.size)setRectangles(previous=>previous.map(rect=>{
    const position=moved.get(rect.id)
    return position?{...rect,x:position.x,y:position.y}:rect
  }))
  // Record real VM geometry changes even when onNodeDragStop is missed.
  if(tool==='move'&&updates.some(change=>
    change.type==='position'&&change.dragging===true&&Boolean(change.position)&&
    !change.id.startsWith('network:')&&nodes.some(node=>
      node.id===change.id&&(
        Math.abs(node.position.x-change.position!.x)>0.5||
        Math.abs(node.position.y-change.position!.y)>0.5
      )
    )
  )){
    setLayoutDirty(true)
    setLayoutMessage('Расположение ВМ изменено. Сохраните схему.')
  }
  onNodesChange(updates.filter(change=>!('id' in change)||(!change.id.startsWith('network:')&&!change.id.startsWith('note:'))))
 }} nodesDraggable={editReady&&tool==='move'} snapToGrid={snapToGrid} snapGrid={[20,20]} nodesConnectable={tool==='flow'} onConnectStart={()=>setDrawingConnection(true)} onConnectEnd={()=>setDrawingConnection(false)} onConnect={connection=>{if(tool==='flow'&&connection.source&&connection.target){stageDirectedFlow(connection.source,connection.target);setInspectedId(null)}}} onEdgeClick={(_,edge)=>selectCanvasEdge(edge.source,edge.target,(edge.data?.flowIds as string[]|undefined)||[])}
 onNodeContextMenu={(event,node)=>openContextMenu(event,node.id.startsWith('note:')?'note':node.id.startsWith('network:')?'network':'vm',node.id.startsWith('note:')?node.id.slice(5):node.id.startsWith('network:')?node.id.slice(8):node.id)}
 onEdgeContextMenu={(event,edge)=>{const ids=(edge.data?.flowIds as string[]|undefined)||[];openContextMenu(event,'flow',ids.length===1?ids[0]:'',ids)}}
 onPaneContextMenu={event=>{
   const point=screenToFlowPosition({x:event.clientX,y:event.clientY})
   const container=visibleRects.filter(rect=>rectContains(rect,point)).sort((a,b)=>a.width*a.height-b.width*b.height)[0]
   openContextMenu(event,container?'network':'pane',container?.id||'')
 }} onNodeClick={(event,node)=>{
 // Network rectangles occupy their whole area; a click on one is not a pane
 // click. The VM tool must still allow placing a VM inside that container.
 if(node.id.startsWith('note:')){setSelectedNoteId(node.id.slice(5));setTool('move');setInspectedId(null);setInspectedNetworkId(null);return}
 if(tool==='vm'&&node.id.startsWith('network:')){
   addVM(screenToFlowPosition({x:event.clientX,y:event.clientY}))
   return
 }
 if(node.id.startsWith('network:')){setInspectedNetworkId(node.id.slice(8));setInspectedId(null);setFocusDependencies(false);return}
 setInspectedNetworkId(null)
 if(tool==='flow')selectFlowComponent(node.id)
 else if(tool==='move'){openPassport(node.id);setFocusDependencies(false)}
}} onNodeDragStart={(_,node)=>{recordUndo();dragHistoryRecorded.current=true;setDraggingNode(true);if(!node.id.startsWith('note:'))startVisualGroupDrag(node)}} onNodeDrag={(_,node)=>updateVisualGroupDrag(node)} onNodeDragStop={(_,node)=>{if(!node.id.startsWith('note:')){finishVisualDrop(node);moveNode(node)}else{setLayoutDirty(true);dragHistoryRecorded.current=false}setDraggingNode(false)} } onPaneClick={handlePaneClick} minZoom={0.08} fitViewOptions={{padding:0.2,maxZoom:nodes.length<=2?0.75:0.9}}><AutoFit layoutKey={systemId+':'+items.length+':'+flows.length} maxFitZoom={nodes.length<=2?0.75:0.9} focusIds={selectedFlowEndpoints} suspended={!layoutReady||drawingConnection||draggingNode||(cameraReady&&!selectedFlowEndpoints.length&&(tool!=='move'||canvasInteracted))} isFitPaused={cameraPaused} onFitSettled={markCameraReady} settleDelayMs={0}/><Background gap={20}/><Controls showInteractive={false}/></ReactFlow>
     {flowGhost&&<svg className="boardFlowGesturePreview" aria-hidden="true" width="100%" height="100%">
       <defs><marker id="board-flow-ghost-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#176bc1"/></marker></defs>
       <line x1={flowGhost.start.x} y1={flowGhost.start.y} x2={flowGhost.end.x} y2={flowGhost.end.y} stroke="#176bc1" strokeWidth="2.5" strokeDasharray="6 3" markerEnd="url(#board-flow-ghost-arrow)"/>
     </svg>}
     {tool==='network'&&<div className="boardNetworkDrawLayer" role="region" aria-label="Поле рисования контейнера"
       onPointerDown={beginNetworkDrag} onPointerMove={moveNetworkDrag} onPointerUp={finishNetworkDrag}
       onPointerCancel={cancelNetworkDrag} onContextMenu={event=>event.preventDefault()}>
       {networkPreview&&<div className="boardNetworkPreview" style={{left:networkPreview.x,top:networkPreview.y,width:networkPreview.width,height:networkPreview.height}} aria-hidden="true"/>}
     </div>}
   </div>

        <div className="boardTools" role="toolbar" aria-label="Инструменты архитектуры">
     {([
       {key:'move',title:'Курсор / перемещение',caption:'Выбрать',icon:MousePointer2,help:'Перетаскивайте блоки и открывайте их паспорта'},
       {key:'vm',title:'+ ВМ',caption:'Добавить ВМ',icon:Monitor,help:'Укажите имя справа и нажмите на схему'},
       {key:'flow',title:'→ Поток',caption:'Поток',icon:GitBranch,help:'Потяните за порт на карточке до целевого компонента или нажмите на две карточки по очереди'},
       {key:'network',title:'▭ Сеть / контейнер',caption:'Контейнер',icon:SquareDashed,help:'Введите название справа, нажмите на холст или нарисуйте прямоугольник'},
       {key:'note',title:'Заметка',caption:'Заметка',icon:StickyNote,help:'Напишите текст справа и нажмите на свободное место холста'},
     ] as const).map(({key,title,caption,icon:Icon,help})=>
        <button type="button" key={key} title={caption+' – '+help} aria-label={title} data-tool={key} aria-pressed={tool===key} disabled={!editReady&&key!=='move'}
          onClick={()=>{
            const activate=()=>{setDockCollapsed(false);setTool(key);setInspectedId(null);setInspectedNetworkId(null);setFocusDependencies(false);setDrawing(null);setError('');setLayoutMessage('');setReviewOpen(false);cancelNetworkDrag()}
            if(key===tool)activate()
            else leaveExistingFlow(activate)
          }}>
          <Icon size={19} strokeWidth={1.8} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">{caption}</span>
        </button>)}
     <span className="boardToolsSeparator" aria-hidden="true"/>
     <button type="button" title="Отменить последнее действие (Ctrl+Z)" aria-label="Отменить действие" disabled={!undoStack.length||busy||layoutBusy||Boolean(pendingGrouping)||Boolean(preview)||showHistory||deleteBusy} onClick={undo}><Undo2 size={19} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">Назад</span></button>
     <button type="button" title="Повторить действие (Ctrl+Shift+Z / Ctrl+Y)" aria-label="Повторить действие" disabled={!redoStack.length||busy||layoutBusy||Boolean(pendingGrouping)||Boolean(preview)||showHistory||deleteBusy} onClick={redo}><Redo2 size={19} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">Вперёд</span></button>
     <button type="button" title="Вписать всю схему в экран" aria-label="Показать всё" disabled={!editReady||!graphNodes.length} onClick={()=>void fitView({padding:0.25,duration:250,maxZoom:nodes.length<=2?0.75:0.9})}><Maximize2 size={19} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">Вписать</span></button>
     <button type="button" title={changes.length?'Сохранить новые ВМ, VRF/VLAN и связи через проверку черновика':layoutDirty?'Сохранить расположение блоков':'Расположение сохранено'} aria-label={changes.length?'Сохранить изменения схемы':'Сохранить расположение'} disabled={!editReady||(!layoutDirty&&!changes.length)||layoutBusy||busy} onClick={()=>void saveLayout()}><Save size={19} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">{changes.length?'Сохранить всё':'Сохранить'}</span>{(layoutDirty||changes.length>0)&&<span className="boardUnsavedDot" aria-hidden="true"/>}</button>
     <button type="button" title="История изменений" aria-label="История изменений" onClick={openHistory}><History size={19} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">История</span></button>
     <button type="button" className="boardChangeCount" title="Проверить и сохранить изменения в реестре" aria-label={'Черновик: '+changes.length+' изменений'} disabled={!changes.length} onClick={()=>{setReviewOpen(true);setTool('move');setInspectedId(null)}}>
       <ClipboardCheck size={18} aria-hidden="true"/><span className="boardToolCaption" aria-hidden="true">Черновик ({changes.length})</span><span className="boardCountLabel"> изменений</span>
     </button>
   </div>
     {changes.length>0&&<div className="boardPendingBanner" role="status"><strong>Не сохранено: {changes.filter(c=>c.action==='create_vm').length} ВМ · {changes.filter(c=>c.action==='create_network').length} сетей · {changes.filter(c=>c.action!=='create_vm'&&c.action!=='create_network').length} других</strong><button type="button" onClick={()=>{setDockCollapsed(false);setTool('move');setReviewOpen(true);setError('')}}>Проверить</button></div>}
     {(tool!=='move'||inspectedVM||inspectedNetwork||selectedNoteId||reviewOpen)&&<aside className="boardDock" role="complementary" aria-label="Свойства и изменения схемы">
       <button type="button" className="boardDockToggle" title={dockCollapsed?"Развернуть свойства":"Свернуть свойства"} aria-label={dockCollapsed?"Развернуть панель свойств":"Свернуть панель свойств"} aria-expanded={!dockCollapsed} onClick={()=>setDockCollapsed(v=>!v)}>{dockCollapsed?"‹":"›"}</button>
       {tool!=='move'&&<div className="boardPropertiesHeader"><div><h3>{tool==='vm'?'Виртуальная машина':tool==='flow'?(selectedFlow?'Выбранный поток':activeEdgeFlowIds.length?'Выбор потока':'Новый поток'):tool==='note'?'Заметка':'Сеть / контейнер'}</h3></div><button type="button" aria-label="Закрыть настройки инструмента" onClick={()=>leaveExistingFlow(()=>{setTool('move');setDrawing(null);setError('');setLayoutMessage('');setReviewOpen(false);cancelNetworkDrag()})}>Закрыть ×</button></div>}
          {tool==='note'&&<div className="boardToolFields"><label>Текст заметки<textarea aria-label="Текст новой заметки" value={noteText} onChange={e=>setNoteText(e.target.value)} maxLength={2000}/></label><button type="button" disabled={!noteText.trim()} onClick={()=>{recordUndo();const id=makeId();setNotes(previous=>[...previous,{id,x:90+notes.length*25,y:90+notes.length*25,text:noteText.trim()}]);setSelectedNoteId(id);setLayoutDirty(true);setTool('move')}}>Добавить заметку</button></div>}
          {tool==='vm'&&<div className="boardToolFields"><label>Имя ВМ <input value={name} onChange={e=>setName(e.target.value)} placeholder="Новая ВМ"/></label><button onClick={()=>addVM()}>Разместить на схеме</button></div>}
   {tool==='network'&&<div className="boardToolFields"><label>Название сети * <input ref={networkNameInput} required aria-required="true" aria-invalid={!name.trim()} value={name} onChange={e=>{setName(e.target.value);if(e.target.value.trim())setError('')}} placeholder="Название VRF / VLAN / зоны"/></label>{!name.trim()&&<p className="boardRequiredHint" role="alert">Укажите название</p>}<label>Тип <select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="zone">Зона</option><option value="vlan">VLAN</option><option value="vrf">VRF</option></select></label><small className="boardToolHelp" title="Нажмите на холст или протяните границу контейнера">{drawing?'Рисование контейнера…':'Нажмите или протяните на схеме'}</small></div>}
   {tool==='flow'&&<section className="boardFlowCatalog" aria-label="Выбор технического потока">
     <label>Поток на текущем холсте
       <select aria-label="Выбрать поток на схеме" value={selectedFlowId} onChange={event=>{
         if(event.target.value)selectFlowInDock(event.target.value)
         else leaveExistingFlow(startNewFlow)
       }}>
         <option value="">Выберите поток для редактирования ({selectableFlows.length})</option>
         {selectableFlows.slice().sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(flow=><option key={flow.id} value={flow.id}>
           {flow.name||'Без названия'} · {allVMs.find(vm=>vm.id===flow.source_id)?.name||'Источник'} → {allVMs.find(vm=>vm.id===flow.target_id)?.name||'Получатель'} · {[flow.protocol,flow.port].filter(Boolean).join(':')||'протокол не указан'} · {flow.id.slice(0,8)}
         </option>)}
       </select>
     </label>
     {outOfScopeFlowCount>0&&<small className="boardFlowScopeHint" title="Чтобы увидеть потоки других ИС, выберите нужную систему сверху">Вне схемы: {outOfScopeFlowCount}</small>}
     {selectedFlow&&selectedDraftFlow&&<div className="boardFlowReassign" role="group" aria-label="Переподключить выбранный поток">
       <strong>Переподключить: {selectedFlow.name||'Поток без названия'}</strong>

       <label>Источник выбранного потока
         <select aria-label="Источник выбранного потока" value={from} onChange={event=>setFrom(event.target.value)}>
           {allVMs.map(vm=><option key={vm.id} value={vm.id}>{vm.name}</option>)}
         </select>
       </label>
       <label>Получатель выбранного потока
         <select aria-label="Получатель выбранного потока" value={to} onChange={event=>setTo(event.target.value)}>
           {allVMs.map(vm=><option key={vm.id} value={vm.id}>{vm.name}</option>)}
         </select>
       </label>
       <button type="button" disabled={!from||!to||from===to||(from===selectedFlow.source_id&&to===selectedFlow.target_id)}
         onClick={reassignDraftFlow}>Изменить подключение выбранного потока</button>
     </div>}
   </section>}
   {tool==='flow'&&!selectedFlow&&!activeEdgeFlowIds.length&&<div className="boardToolFields"><small className="boardToolHelp" title="Создайте поток двумя кликами по ВМ или протяните линию между точками подключения. Для изменения потока перетащите его маркер.">Источник → получатель</small><label>Откуда <select aria-label="Откуда" value={from} onChange={e=>setFrom(e.target.value)}><option value="">Выберите</option>{allVMs.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label><label>Куда <select aria-label="Куда" value={to} onChange={e=>setTo(e.target.value)}><option value="">Выберите</option>{allVMs.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label><label>Направление (при выборе вручную) <select value={direction} onChange={e=>setDirection(e.target.value as typeof direction)}><option value="forward">→</option><option value="reverse">←</option><option value="both">↔ (два потока)</option></select></label><label>Протокол <input value={protocol} onChange={e=>setProtocol(e.target.value)}/></label><label>Порт <input value={port} onChange={e=>setPort(e.target.value)}/></label><label>Защита <input value={security} onChange={e=>setSecurity(e.target.value)}/></label><button onClick={()=>{addFlow()}}>Добавить поток по выбранным компонентам</button></div>}
   {tool==='flow'&&selectedDraftFlow&&<section className="boardToolFields boardFlowDraftEditor" aria-label="Параметры нарисованного потока"><h4>Нарисованный поток · черновик</h4><p>{allVMs.find(v=>v.id===selectedDraftFlow.source_id)?.name||'Источник'} → {allVMs.find(v=>v.id===selectedDraftFlow.target_id)?.name||'Получатель'}</p><label>Название <input value={selectedDraftFlow.name||''} onChange={e=>updateSelectedDraftFlow({name:e.target.value})}/></label><label>Протокол <input value={selectedDraftFlow.protocol||''} onChange={e=>updateSelectedDraftFlow({protocol:e.target.value})}/></label><label>Порт <input value={selectedDraftFlow.port||''} onChange={e=>updateSelectedDraftFlow({port:e.target.value})} placeholder="Необязательно"/></label><label>Защита <input value={selectedDraftFlow.security||''} onChange={e=>updateSelectedDraftFlow({security:e.target.value})}/></label><button type="button" onClick={()=>{setChanges(p=>p.filter(c=>c.id!==selectedDraftFlowId));setFlowAnchors(p=>{const copy={...p};delete copy[selectedDraftFlowId];return copy});setSelectedDraftFlowId('');setPreview(null)}}>Удалить стрелку из черновика</button><button type="button" onClick={startNewFlow}>Новый поток</button></section>}
   {tool==='flow'&&!selectedFlow&&activeEdgeFlowIds.length>0&&<button type="button" onClick={startNewFlow}>Новый поток</button>}
   {tool==='flow'&&activeEdgeFlowIds.length>0&&<section className="boardFlowEdgeList" aria-label="Потоки выбранной стрелки">
     <h4>Связи на стрелке ({activeEdgeFlowIds.length})</h4>
     {activeEdgeFlowIds.length>1&&!selectedFlow&&<small className="boardToolHelp">Выберите нужную связь</small>}
     {activeEdgeFlowIds.map(id=>{
       const flow=effectiveFlows.find(f=>f.id===id)
       if(!flow)return null
       return <button type="button" className={selectedExistingFlowId===id||selectedDraftFlowId===id?'boardFlowSelected':''} key={id} onClick={()=>selectFlowInDock(id)}>
         <strong>{flow.name||'Поток без названия'}</strong><small>{[flow.protocol,flow.port].filter(Boolean).join(' / ')||'Протокол и порт не указаны'} · {flows.some(f=>f.id===id)?'Реестр':'Черновик'}</small>
       </button>
     })}
   </section>}
   {tool==='flow'&&selectedExistingFlow&&selectedEffectiveFlow&&<ExistingFlowEditor ref={flowDraftRef} key={'flow-editor:'+selectedExistingFlow.id} original={flowValues(selectedExistingFlow)} current={flowValues(selectedEffectiveFlow)}
     sourceId={from} targetId={to} currentSourceId={selectedEffectiveFlow.source_id} currentTargetId={selectedEffectiveFlow.target_id}
     endpointOptions={allVMs}
     onSourceChange={setFrom} onTargetChange={setTo}
     staged={Boolean(selectedExistingChange)}
     onStage={(values,sourceId,targetId)=>{
       stageExistingFlowEdit(selectedExistingFlow,values,sourceId,targetId)
       if(sourceId!==selectedEffectiveFlow.source_id||targetId!==selectedEffectiveFlow.target_id){
         setFlowAnchors(previous=>({...previous,[selectedExistingFlow.id]:automaticPorts(sourceId,targetId)}))
       }
     }} onUndo={discardExistingFlowEdit}
     onClose={closeExistingFlow}/>}
   {tool==='flow'&&selectedExistingFlow&&
     <FlowAttributeMap key={'flow-data-map:'+selectedExistingFlow.id} flowId={selectedExistingFlow.id} request={request}/>}
   {selectedNoteId&&tool==='move'&&notes.some(n=>n.id===selectedNoteId)&&<div className="boardToolFields" aria-label="Редактирование заметки"><h3>Заметка</h3><textarea aria-label="Текст выбранной заметки" onFocus={recordUndo} maxLength={2000} value={notes.find(n=>n.id===selectedNoteId)?.text||''} onChange={e=>{setNotes(previous=>previous.map(note=>note.id===selectedNoteId?{...note,text:e.target.value}:note));setLayoutDirty(true)}}/><button type="button" onClick={()=>setSelectedNoteId('')}>Закрыть заметку</button></div>}


       {tool==='move'&&inspectedNetwork&&<section className="boardToolFields" aria-label="Свойства контейнера"><h3>{inspectedNetwork.name} · {inspectedNetwork.kind.toUpperCase()}</h3><small className="boardToolHelp">Вложенных объектов: {descendants('network:'+inspectedNetwork.id,parents).size}</small>{onEditNetwork&&networks.some(n=>n.id===inspectedNetwork.id)&&<button type="button" onClick={()=>onEditNetwork(inspectedNetwork.id)}>Редактировать параметры сети</button>}<button type="button" onClick={()=>setInspectedNetworkId(null)}>Вернуться к схеме</button></section>}
   {tool==='move'&&inspectedVM&&<aside className="boardInspector" role="dialog" aria-modal="false" aria-label={'Паспорт компонента '+inspectedVM.name}>
     <div className="boardInspectorHeader"><div><small>Паспорт компонента</small><h3>{inspectedVM.name}</h3></div><button type="button" aria-label="Закрыть паспорт" onClick={()=>{setInspectedId(null);setFocusDependencies(false)}}>Закрыть ×</button></div>
     <div className="boardInspectorBody">
       {editingPassport&&<div className="boardPassportEdit"><label>Название<input aria-label="Название компонента" value={passportDraft.name} onChange={e=>setPassportDraft(p=>({...p,name:e.target.value}))}/></label><label>Описание<textarea aria-label="Описание компонента" value={passportDraft.description} onChange={e=>setPassportDraft(p=>({...p,description:e.target.value}))}/></label><label>Назначение<input aria-label="Назначение компонента" value={passportDraft.purpose} onChange={e=>setPassportDraft(p=>({...p,purpose:e.target.value}))}/></label><label>Среда<input aria-label="Среда компонента" value={passportDraft.environment} onChange={e=>setPassportDraft(p=>({...p,environment:e.target.value}))}/></label><div><button type="button" disabled={!passportDraft.name.trim()} onClick={stagePassport}>Добавить в черновик</button><button type="button" onClick={()=>setEditingPassport(false)}>Отмена</button></div></div>}
        {!editingPassport&&<dl><dt>Тип</dt><dd>{inspectedVM.kind}</dd><dt>Система</dt><dd>{ownerName||inspectedVM.system_id}</dd><dt>Назначение</dt><dd>{inspectedVM.description||String(inspectedVM.details?.purpose||inspectedVM.details?.role||'Не указано')}</dd><dt>Среда</dt><dd>{String(inspectedVM.details?.environment||'Не указана')}</dd></dl>}
       <h4>Сетевые интерфейсы</h4>
       {interfaces.filter(n=>n.item_id===inspectedVM.id).map(n=><div className="boardInspectorItem" key={n.id}><strong>{n.name}</strong><small>{[n.zone_id&&'Зона: '+(networks.find(x=>x.id===n.zone_id)?.name||n.zone_id),n.vlan_id&&'VLAN: '+(networks.find(x=>x.id===n.vlan_id)?.name||n.vlan_id),n.vrf_id&&'VRF: '+(networks.find(x=>x.id===n.vrf_id)?.name||n.vrf_id)].filter(Boolean).join(' · ')||'Без сетевой привязки'}</small></div>)}
       {!interfaces.some(n=>n.item_id===inspectedVM.id)&&<p>Интерфейсы не указаны.</p>}
       <h4>Связанные потоки ({inspectedFlows.length})</h4>
       {inspectedFlows.map(f=><div className="boardInspectorItem" key={f.id}><strong>{f.name||'Поток'}</strong><span>{allVMs.find(v=>v.id===f.source_id)?.name||f.source_id} → {allVMs.find(v=>v.id===f.target_id)?.name||f.target_id}</span><small>{f.protocol||'Протокол не указан'}{f.port?':'+f.port:''}</small><button type="button" onClick={()=>{setSelectedEdgeFlowIds([f.id]);selectFlowInDock(f.id)}}>Открыть параметры потока</button></div>)}
       {!inspectedFlows.length&&<p>Связанных потоков нет.</p>}
       {items.some(item=>item.id===inspectedVM.id)?<MonitoringPanel targetType="component" targetId={inspectedVM.id} request={request} systems={Object.entries(ownerBySystemId).map(([id,name])=>({id,name}))}/>:<p className="monitoringHint">Для настройки мониторинга сначала сохраните новую ВМ в реестр.</p>}
     </div>
     <div className="boardInspectorActions"><button type="button" onClick={()=>setEditingPassport(v=>!v)}>{editingPassport?"Скрыть редактирование":"Редактировать паспорт"}</button><label><input type="checkbox" checked={focusDependencies} onChange={e=>setFocusDependencies(e.target.checked)}/> Выделить зависимости</label><button type="button" onClick={()=>{setFrom(inspectedVM.id);setTo('');setTool('flow');setInspectedId(null);setFocusDependencies(false)}}>Добавить поток</button><button type="button" onClick={()=>{setInspectedId(null);setFocusDependencies(false)}}>Закрыть</button></div>
   </aside>}
       {reviewOpen&&changes.length>0&&<div className="boardReview"><div className="boardReviewHeader"><strong>Черновик: {changes.length} изменений</strong><button type="button" onClick={()=>setReviewOpen(false)} aria-label="Закрыть черновик">Закрыть ×</button></div>{demoMode?<p role="status">Для проверки и сохранения изменений войдите по паролю.</p>:<>
         <label>Причина изменений <input value={reason} onChange={e=>{setReason(e.target.value);setPreview(null)}} placeholder="Например: актуализация схемы ИС после изменения сети"/></label>
         <button disabled={busy} onClick={submitPreview}>Проверить изменения ({changes.length})</button>
       </>}<button disabled={!changes.length||busy} onClick={discardDraft}>Отменить черновик</button></div>}
     </aside>}
     {contextMenu&&createPortal(<div className="boardContextMenu" role="menu" aria-label="Действия с объектом" style={{position:'fixed',left:contextMenu.x,top:contextMenu.y,maxHeight:`calc(100dvh - ${contextMenu.y+8}px)`,boxSizing:'border-box',zIndex:250}}>
       {contextMenu.kind!=='pane'&&<div className="boardContextMeta">
       <strong>{contextMenu.kind==='note'?'Заметка':contextMenu.kind==='flow'?'Поток':contextMenu.kind==='network'?'Сеть / VLAN / VRF':'Компонент'}</strong>
       {contextMenu.id&&<small>ID: {contextMenu.id.slice(0,8)} · {contextMenu.kind==='vm'?items.find(item=>item.id===contextMenu.id)?.name:contextMenu.kind==='network'?allNetworks.find(item=>item.id===contextMenu.id)?.name:contextMenu.kind==='flow'?effectiveFlows.find(item=>item.id===contextMenu.id)?.name:notes.find(note=>note.id===contextMenu.id)?.text.slice(0,35)}</small>}
       {contextMenu.id&&<button type="button" role="menuitem" onClick={()=>{void navigator.clipboard?.writeText(contextMenu.id).then(()=>setLayoutMessage('ID скопирован')).catch(()=>setLayoutMessage('Не удалось скопировать ID'))}}>Копировать ID</button>}
     </div>}
     {contextMenu.kind==='pane'?<button type="button" role="menuitem" onClick={()=>{setContextMenu(null);setTool('note')}}>Добавить заметку</button>:<>
       {contextMenu.kind==='flow'&&contextMenu.flowIds&&contextMenu.flowIds.length>1?<><strong>Выберите поток ({contextMenu.flowIds.length})</strong>{contextMenu.flowIds.map(id=><button role="menuitem" type="button" key={id} onClick={()=>{selectFlowInDock(id);setContextMenu({...contextMenu,id,flowIds:[id]})}}>{effectiveFlows.find(flow=>flow.id===id)?.name||id.slice(0,8)}</button>)}</>:<>
       <button type="button" role="menuitem" onClick={()=>{if(contextMenu.kind==='flow')selectFlowInDock(contextMenu.id);else if(contextMenu.kind==='vm')openPassport(contextMenu.id);else if(contextMenu.kind==='note')setSelectedNoteId(contextMenu.id);else setInspectedNetworkId(contextMenu.id);setTool(contextMenu.kind==='flow'?'flow':'move');setContextMenu(null)}}>{contextMenu.kind==='note'?'Редактировать заметку':'Открыть свойства'}</button>
       <button type="button" role="menuitem" disabled={deleteBusy||Boolean(blockersFor(contextMenu.kind,contextMenu.id).length)} onClick={()=>void deleteCanvasObject(contextMenu.kind,contextMenu.id)}>Удалить</button>
       {blockersFor(contextMenu.kind,contextMenu.id).length>0&&<div role="status" className="boardContextBlockers"><strong>Удалению препятствуют:</strong>{blockersFor(contextMenu.kind,contextMenu.id).map(value=><div key={value}>{value}</div>)}
       {contextMenu.kind==='network'&&interfaces.filter(nic=>nic.zone_id===contextMenu.id||nic.vlan_id===contextMenu.id||nic.vrf_id===contextMenu.id).map(nic=><button type="button" key={nic.id} onClick={()=>{openPassport(nic.item_id);setTool('move');setContextMenu(null)}}>Открыть {allVMs.find(vm=>vm.id===nic.item_id)?.name||nic.item_id} · {nic.name}</button>)}
       {contextMenu.kind==='vm'&&flows.filter(flow=>flow.source_id===contextMenu.id||flow.target_id===contextMenu.id).map(flow=><button type="button" key={flow.id} onClick={()=>{selectFlowInDock(flow.id);setContextMenu(null)}}>Открыть поток: {flow.name}</button>)}
       </div>}
       </>}
       </>}
       <button type="button" onClick={()=>setContextMenu(null)}>Закрыть меню</button>
     </div>,document.fullscreenElement||document.body)}
     {(Boolean(error)||Boolean(layoutMessage))&&<div className="boardCanvasToast" role="status">{error||layoutMessage}<button type="button" aria-label="Закрыть сообщение" onClick={()=>{setError('');setLayoutMessage('')}}>✕</button></div>}
   </div>
   {pendingGrouping&&<div className="boardConfirm" role="dialog" aria-modal="true" aria-label="Подтверждение вложенности">
     <div className="boardConfirmInner boardGroupingConfirm">
       <h3>{pendingGrouping.to?'Добавить объект в группу?':'Вывести объект из группы?'}</h3>
       <p><strong>{pendingGrouping.name}</strong> {pendingGrouping.to?'→ '+(groupingTarget?.name||'контейнер'):'→ вне сетевых контейнеров'}.</p>
       <p>Подтверждение создаёт постоянную архитектурную связь «находится внутри». При перемещении VRF или VLAN все связанные вложенные объекты будут двигаться вместе с родителем.</p>
       {!!groupingTarget&&groupingTarget.kind==='vrf'&&<p className="boardGroupingNote">VLAN внутри VRF – логическая группировка. Маршрутизация VLAN через VRF требует отдельного L3-шлюза / SVI и не создаётся перемещением.</p>}
       {!!groupingVM&&groupingTarget?.kind==='vlan'&&<div className="boardGroupingNic">
         <label>Техническая привязка интерфейса к VLAN (необязательно)
           <select value={nicForGrouping} onChange={e=>setNicForGrouping(e.target.value)}>
             <option value="">Только архитектурная связь</option>
             {interfaces.filter(n=>n.item_id===groupingVM.id).map(n=><option key={n.id} value={n.id}>Привязать {n.name} к VLAN</option>)}
             <option value="new">Создать новый интерфейс</option>
           </select>
         </label>
         {nicForGrouping==='new'&&<label>Имя нового интерфейса
           <input value={newNicName} onChange={e=>setNewNicName(e.target.value)} placeholder="eth0"/>
         </label>}
         <small>Реальная привязка VLAN будет записана в технический реестр только после проверки черновика и подтверждения. IP-адрес не назначается.</small>
       </div>}
       <p className="boardGroupingNote">Перемещение на схеме не меняет конфигурацию VMware, коммутаторов или маршрутизаторов.</p>
       <div className="boardGroupingActions">
         <button type="button" onClick={cancelGrouping}>{pendingGrouping.newlyCreated?'Оставить без группы':'Отменить перенос'}</button>
         <button type="button" className="primary" onClick={confirmGrouping}>Подтвердить связь</button>
       </div>
     </div>
   </div>}
   {pendingFlowExit&&<UnsavedFlowDecision canSave={!busy&&!layoutBusy} saveLabel="Сохранить в черновик"
     onContinue={()=>setPendingFlowExit(null)}
     onDiscard={()=>{flowDraftRef.current?.discard();setPendingFlowExit(null);pendingFlowExit()}}
     onSave={()=>{setPendingFlowExit(null);if(flowDraftRef.current?.stage())pendingFlowExit()}}/>}
   {showHistory&&<dialog ref={historyDialogRef} className="boardConfirm boardHistoryDialog" aria-label="Журнал изменений архитектуры" onCancel={event=>{event.preventDefault();closeHistory()}}><div className="boardConfirmInner"><h3>Журнал изменений схемы</h3><div className="boardHistoryScope" role="group" aria-label="Область истории"><button type="button" aria-pressed={!showAllHistory} onClick={()=>void loadHistory(false)}>Текущая ИС</button><button type="button" aria-pressed={showAllHistory} onClick={()=>void loadHistory(true)}>Весь журнал</button></div>
   {historyPending&&<p role="status">Загружаем журнал…</p>}
   {historyError&&<div><p role="alert">Не удалось загрузить журнал.</p><button type="button" onClick={()=>void loadHistory(showAllHistory)}>Повторить</button></div>}
   <ol>{history.map(entry=>{
    const confirmation=confirmationSummary(entry.changes)
    return <li key={entry.id}>
      <strong>{new Date(entry.timestamp).toLocaleString('ru-RU')}</strong> – {entry.reason}
      {confirmation
        ? <p>Ревизия решения: {confirmation.revision} · Проверено изменений: {confirmation.checks}</p>
        : <> · {entry.changes.length} операций</>}
      <details><summary>Посмотреть состав</summary>{entry.audit_ids&&<p>Записи аудита: {entry.audit_ids.join(' · ')}</p>}<pre>{JSON.stringify(entry.changes,null,2)}</pre></details>
    </li>
   })}</ol>{!historyPending&&!historyError&&!history.length&&<p>{showAllHistory?'Записей пока нет.':'По этой ИС изменений пока нет.'}</p>}<button type="button" onClick={closeHistory}>Вернуться к редактированию</button></div></dialog>}
   {preview&&<div className="boardConfirm" role="dialog" aria-modal="true" aria-label="Подтверждение изменений архитектуры"><div className="boardConfirmInner"><h3>Подтверждение изменений</h3><p>Причина: {reason}. Будет сохранено {preview.count} операций. Для существующих интерфейсов сверяется прежняя сеть.</p><ol>{preview.changes.map((change,i)=>{
      const original=changes.find(item=>item.id===change.id)
      const objectName=original?.name||allVMs.find(vm=>vm.id===change.id)?.name||flows.find(flow=>flow.id===change.id)?.name||networks.find(net=>net.id===change.id)?.name||'Объект '+change.id.slice(0,8)
      const labels:Record<string,string>={name:'Название',description:'Описание',source_id:'Источник',target_id:'Получатель',network_id:'Сеть',protocol:'Протокол',port:'Порт',security:'Защита',verification:'Достоверность',schedule:'Периодичность',kind:'Тип',system_id:'Информационная система',details:'Атрибуты'}
      const before=change.before&&typeof change.before==='object'&&!Array.isArray(change.before)?change.before as Record<string,unknown>:{}
      const after=change.after&&typeof change.after==='object'&&!Array.isArray(change.after)?change.after as Record<string,unknown>:{}
      const fieldChanges=Array.from(new Set([...Object.keys(before),...Object.keys(after)])).filter(field=>JSON.stringify(before[field])!==JSON.stringify(after[field]))
      const display=(value:unknown):string=>value==null||value===''?'не задано':typeof value==='string'?allVMs.find(vm=>vm.id===value)?.name||networks.find(net=>net.id===value)?.name||value:typeof value==='object'?JSON.stringify(value):String(value)
      return <li key={i}><strong>{({create_vm:'Создание ВМ',create_network:'Создание сети',create_flow:'Создание потока',update_flow:'Изменение потока',update_vm:'Изменение ВМ',move_interface:'Перенос интерфейса',create_interface:'Создание интерфейса'} as Record<string,string>)[change.action]||'Изменение объекта'}: {objectName}</strong>
       {change.endpoints&&<div><div>Было: {flowEndpointLabel(change.endpoints.before)}</div><div>Станет: {flowEndpointLabel(change.endpoints.after)}</div></div>}
       {fieldChanges.map(field=><div key={field}>{labels[field]||field}: {display(before[field])} → {display(after[field])}</div>)}
       {!change.endpoints&&!fieldChanges.length&&<div>Будет создана или обновлена запись в реестре</div>}
       <details><summary>Технические сведения</summary><pre>{JSON.stringify({id:change.id,before:change.before,after:change.after},null,2)}</pre></details>
      </li>
     })}</ol><div><button disabled={busy} onClick={()=>{setPreview(null);setReviewOpen(true);setTool('move')}}>Вернуться к редактированию</button><button disabled={busy} className="primary" onClick={commit}>Подтвердить и записать в журнал</button></div></div></div>}
 </section>
}

export default function ArchitectureBoard(props:Props){return <ReactFlowProvider><Editor {...props}/></ReactFlowProvider>}
