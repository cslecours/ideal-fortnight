export interface ParsedJid {
  local?: string
  domain: string
  resource?: string
  bare: string
}

/**
 * Parse an XMPP JID of the form `[ localpart "@" ] domainpart [ "/" resourcepart ]` per RFC 7622.
 */
export const parseJid = (jid: string): ParsedJid => {
  const slashIndex = jid.indexOf("/")
  const bare = slashIndex === -1 ? jid : jid.slice(0, slashIndex)
  const rawResource = slashIndex === -1 ? undefined : jid.slice(slashIndex + 1)
  const resource = rawResource || undefined

  const atIndex = bare.indexOf("@")
  const rawLocal = atIndex === -1 ? undefined : bare.slice(0, atIndex)
  const local = rawLocal || undefined
  const domain = atIndex === -1 ? bare : bare.slice(atIndex + 1)

  return { local, domain, resource, bare }
}

export const getDomain = (jid: string): string => parseJid(jid).domain

/**
 * The term "bare JID" refers to an XMPP address of the form <localpart@domainpart> (for an account at a server) or of the form <domainpart> (for a server).
 */
export const getBareJidFromJid = (jid: string): string => parseJid(jid).bare

export const getResourceFromJid = (jid: string): string | undefined => parseJid(jid).resource

export const getNodeFromJid = (jid: string): string | undefined => parseJid(jid).local
