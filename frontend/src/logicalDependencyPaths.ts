type DependencyLink={id:string;source_id:string;target_id:string;kind:string}
type DependencyWalk='upstream'|'downstream'

/** One shortest path per reachable system, in traversal order from the focus. */
export function logicalDependencyPaths(links:DependencyLink[], focus:string, direction:DependencyWalk){
 const adjacency=new Map<string,{next:string;edgeId:string}[]>()
 for(const edge of links){
  if(edge.kind!=='depends_on')continue
  const [from,next]=direction==='upstream'?[edge.source_id,edge.target_id]:[edge.target_id,edge.source_id]
  const step={next,edgeId:edge.id}
  const neighbors=adjacency.get(from)
  if(neighbors)neighbors.push(step)
  else adjacency.set(from,[step])
 }
 const visited=new Set([focus])
 const queue=[{nodes:[focus],edges:[] as string[]}]
 for(let i=0;i<queue.length;i++){
  const path=queue[i]
  for(const {next,edgeId} of adjacency.get(path.nodes[path.nodes.length-1])??[]){
   if(visited.has(next))continue
   visited.add(next)
   queue.push({nodes:[...path.nodes,next],edges:[...path.edges,edgeId]})
  }
 }
 return queue.slice(1)
}
