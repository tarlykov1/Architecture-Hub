// Give each same-document entry a position so a cancelled traversal can
// return to the original entry while preserving the forward history.
let position: number = history.state?.workspacePosition ?? 0
let currentUrl = location.href
history.replaceState({...history.state, workspacePosition: position}, '')

export function writeWorkspaceUrl(url: string | URL, replace = false, state = {}) {
  if (!replace) position++
  const data = {...state, workspacePosition: position}
  if (replace) history.replaceState(data, '', url)
  else history.pushState(data, '', url)
  currentUrl = location.href
}

// Consumers should restore local selections only after the shell accepts Back/Forward.
export const workspaceTraversalAccepted = 'architecture-hub:workspace-traversal-accepted'
let restoring = false
export function acceptWorkspaceTraversal(event: PopStateEvent, leave: () => boolean) {
  const destination = event.state?.workspacePosition
  if (restoring && destination === position) {
    restoring = false
    event.stopImmediatePropagation()
    return false
  }
  if (!leave()) {
    event.stopImmediatePropagation()
    if (typeof destination === 'number' && destination !== position) {
      restoring = true
      history.go(position - destination)
    } else {
      // Entries from a previous application version have no position.
      writeWorkspaceUrl(currentUrl)
    }
    return false
  }
  if (typeof destination === 'number') position = destination
  currentUrl = location.href
  window.dispatchEvent(new Event(workspaceTraversalAccepted))
  return true
}
