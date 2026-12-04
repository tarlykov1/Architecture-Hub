/**
 * One canonical browser URL per architecture workspace.
 * Preserve only meaningful entity context; transient filters remain local UI state.
 */
export const SECTION_PATHS = {
  home: '/',
  systems: '/systems',
  infrastructure: '/components',
  flows: '/flows',
  decisions: '/decisions',
  business: '/business',
  networks: '/networks',
  topology: '/topology',
  incidents: '/incidents',
  knowledge: '/knowledge',
} as const

export type Section = keyof typeof SECTION_PATHS
export type WorkspaceRoute = {layer: Section; systemId: string; passportId: string; passportExpanded: boolean; flowId: string}

const PATH_SECTIONS = Object.fromEntries(
  Object.entries(SECTION_PATHS).map(([section, path]) => [path, section])
) as Record<string, Section>

export function parseWorkspaceRoute(location: Pick<Location, 'pathname' | 'search'>): WorkspaceRoute {
  const pathname = location.pathname.replace(/\/+$/, '') || '/'
  const params = new URLSearchParams(location.search)
  const map = params.get('map')
  let layer = PATH_SECTIONS[pathname] ?? 'home'
  if(pathname==='/flows'&&!params.has('flow')&&(map==='business'||map==='logical'))layer='home'
  if(pathname==='/'&&(map==='flows'||map==='sequence'))layer='flows'
  const systemId = layer === 'infrastructure' || layer === 'flows' || layer === 'home'
    ? (params.get('system') || '')
    : ''
  const passportId = layer === 'systems' ? params.get('passport') || '' : ''
  const flowId = layer === 'flows' ? params.get('flow') || '' : ''
  return {layer, systemId, passportId, passportExpanded: Boolean(passportId) && params.get('expanded') === '1', flowId}
}

export function workspaceRouteUrl(layer: Section, systemId = '', passportId = '', passportExpanded = false, flowId = ''): string {
  const path = SECTION_PATHS[layer]
  if(layer==='home')return '/flows?map=business'
  if (layer === 'systems' && passportId) {
    return path + '?passport=' + encodeURIComponent(passportId) + (passportExpanded ? '&expanded=1' : '')
  }
  if (layer === 'flows' && flowId) {
    return path + (systemId ? '?system=' + encodeURIComponent(systemId) + '&' : '?') + 'flow=' + encodeURIComponent(flowId)
  }
  if ((layer !== 'infrastructure' && layer !== 'flows') || !systemId) return path
  return path + '?system=' + encodeURIComponent(systemId)
}

export type OverviewMode = 'business' | 'flows' | 'sequence' | 'logical'
export function readOverviewMode(search: string): OverviewMode {
  const mode = new URLSearchParams(search).get('map')
  return mode === 'flows' || mode === 'sequence' || mode === 'logical' ? mode : 'business'
}

export type DependencyDirection = 'all' | 'upstream' | 'downstream'
export function readDependencyDirection(search: string): DependencyDirection {
  const direction = new URLSearchParams(search).get('dependency')
  return direction === 'upstream' || direction === 'downstream' ? direction : 'all'
}

export function withBusinessAreas(url:string, areaIds:string[]):string {
  const target=new URL(url,window.location.origin)
  for(const id of areaIds)target.searchParams.append('area',id)
  return target.pathname+target.search
}
