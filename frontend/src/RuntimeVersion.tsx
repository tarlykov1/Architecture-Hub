import {useState} from 'react'

declare const __BUILD_REVISION__: string
type Versions = {
  api_revision: string | null
  database_heads: string[]
  expected_heads: string[]
}
function isHeads(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(head => typeof head === 'string' && head.trim() !== '')
}

function isVersions(value: unknown): value is Versions {
  if (typeof value !== 'object' || value === null) return false
  const data = value as Partial<Versions>
  return (data.api_revision === null ||
    (typeof data.api_revision === 'string' && /^[0-9a-f]{40}$/.test(data.api_revision))) &&
    isHeads(data.database_heads) && isHeads(data.expected_heads)
}

type Props = {request: <T>(url: string, init?: RequestInit) => Promise<T>}

export default function RuntimeVersion({request}: Props) {
  const [versions, setVersions] = useState<Versions | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  async function load() {
    setBusy(true)
    setFailed(false)
    setVersions(null)
    try {
      const data = await request<unknown>('/api/auth/runtime-version', {cache: 'no-store'})
      if (!isVersions(data)) throw new Error('Invalid runtime version response')
      setVersions(data)
    } catch {
      setVersions(null)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const uiRevision = __BUILD_REVISION__
  const uiRevisionKnown = /^[0-9a-f]{40}$/.test(uiRevision)
  const revisionMatches = versions && uiRevisionKnown && versions.api_revision
    ? uiRevision === versions.api_revision : null
  const databaseStatus = !versions ? null : !versions.expected_heads.length
    ? 'Не удалось определить ожидаемую ревизию базы.'
    : !versions.database_heads.length
      ? 'Нет отметки Alembic. Соответствие схемы базы не подтверждено.'
      : JSON.stringify([...versions.database_heads].sort()) === JSON.stringify([...versions.expected_heads].sort())
        ? 'Ревизия базы соответствует сборке API.' : 'Ревизия базы отличается от ожидаемой.'
  return <details onToggle={event => {
    if (event.currentTarget.open && !busy) void load()
  }}>
    <summary>Версии приложения и базы</summary>
    <p>Интерфейс · <code>{uiRevisionKnown ? uiRevision : 'Версия не указана'}</code></p>
    {busy && <p role="status">Проверяем версии…</p>}
    {failed && <p role="status">Сведения о версии API недоступны.</p>}
    {versions && <>
      <p>API · <code>{versions.api_revision || 'Версия не указана'}</code></p>
      <p role="status">{revisionMatches === null
        ? 'Сравнить версии интерфейса и API не удалось.'
        : revisionMatches
          ? 'Интерфейс и API собраны из одного коммита.'
          : 'Интерфейс и API собраны из разных коммитов.'}</p>
      <p>Ревизия базы · <code>{versions.database_heads.join(', ') || 'Отметка Alembic отсутствует'}</code></p>
      <p>Ожидаемая ревизия · <code>{versions.expected_heads.join(', ') || 'Не определена'}</code></p>
      <p role="status">{databaseStatus}</p>
    </>}
    <button type="button" disabled={busy} onClick={() => void load()}>Обновить сведения</button>
  </details>
}
