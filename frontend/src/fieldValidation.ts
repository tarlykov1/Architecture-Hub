/** User-facing validation complements authoritative API checks. */
export function flowPortError(value: string): string {
  const port = value.trim()
  if (!port) return ''
  if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return 'Укажите один порт от 1 до 65535 либо оставьте поле пустым.'
  }
  return ''
}

/** A single IPv4/IPv6 address, optionally with a CIDR prefix. */
export function ipAddressError(value: string): string {
  const address = value.trim()
  if (!address) return ''
  const parts = address.split('/')
  const error = 'Введите корректный IPv4/IPv6-адрес, при необходимости с префиксом сети.'
  if (parts.length > 2 || !parts[0]) return error
  const host = parts[0]
  const ipv6 = host.includes(':')
  if (ipv6) {
    try {
      const parsed = new URL('http://[' + host + ']/')
      if (!parsed.hostname.startsWith('[')) return error
    } catch {
      return error
    }
  } else {
    const octets = host.split('.')
    if (octets.length !== 4 || octets.some(octet =>
      !/^(0|[1-9][0-9]{0,2})$/.test(octet) || Number(octet) > 255
    )) return error
  }
  if (parts.length === 2) {
    const prefix = parts[1]
    const max = ipv6 ? 128 : 32
    if (!/^(0|[1-9][0-9]*)$/.test(prefix) || Number(prefix) > max) return error
  }
  return ''
}

/** Compare hosts rather than textual prefixes; IPv6 is canonicalized by URL parsing. */
export function canonicalInterfaceHost(value:string):string {
  const host=value.trim().split('/')[0]
  if (!host || ipAddressError(value)) return ''
  return host.includes(':') ? new URL('http://['+host+']/').hostname : host
}

type InterfaceAddress={id?:string;ip_address:string;vrf_id:string|null}
export function matchingInterfaceAddresses<T extends InterfaceAddress>(
  draft:InterfaceAddress, interfaces:readonly T[], currentId?:string
):{sameVrf:T[];unknownVrf:T[]} {
  const sameVrf:T[]=[], unknownVrf:T[]=[]
  const host=canonicalInterfaceHost(draft.ip_address)
  if(!host)return {sameVrf,unknownVrf}
  for(const entry of interfaces){
    if(entry.id===currentId||canonicalInterfaceHost(entry.ip_address)!==host)continue
    if(!draft.vrf_id||!entry.vrf_id)unknownVrf.push(entry)
    else if(draft.vrf_id===entry.vrf_id)sameVrf.push(entry)
  }
  return {sameVrf,unknownVrf}
}
