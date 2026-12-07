import { createElement } from "../../xml/createElement.js"
import { findChildElement, getChildText } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin } from "../BasePlugin.js"
import { buildSubmitForm } from "../extensions/dataForms.js"
import type { DelayInfo } from "../extensions/delay.js"
import { parseForwarded } from "../extensions/forwarding.js"
import { buildRsmSet, parseRsmSet, type RsmSet } from "../extensions/rsm.js"
import { getBareJidFromJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import { iqStanza, queryStanzaPart } from "../stanza.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { detectErrors } from "../xmpp.errors.js"

export type { RsmSet }

export interface MamQueryOptions {
  /** Archive JID (omit to query your own archive). */
  jid?: string
  queryid?: string
  /** Filter archive by peer JID (XEP-0313 `with` field). */
  with?: string
  /** Filter archive for messages on or after this timestamp (XEP-0313 `start` field). */
  start?: Date | string
  /** Filter archive for messages on or before this timestamp (XEP-0313 `end` field). */
  end?: Date | string
  /** Filter messages before a specific archive ID (MAM:2 `before-id` field). */
  beforeId?: string
  /** Filter messages after a specific archive ID (MAM:2 `after-id` field). */
  afterId?: string
  /** Filter specific archive IDs (MAM:2 `ids` field). */
  ids?: string[]
  /** Reverse page order (newest first) per XEP-0313 `<flip-page/>`. */
  flipPage?: boolean
  before?: string
  after?: string
  max?: number
}

/** @deprecated Use `MamQueryOptions`. */
export type QueryOptions = MamQueryOptions

export interface ArchivedMessage {
  archiveId: string
  queryId?: string
  message: Element
  delay?: DelayInfo
  from?: string
  to?: string
  id?: string
  type?: string
  body?: string
  rawResult: Element
}

export interface MamQueryResult {
  results: Element[]
  messages: ArchivedMessage[]
  fin: { complete: boolean }
  set: RsmSet
  hasNextPage: boolean
  nextPageParams: () => false | MamQueryOptions
  previousPageParams: () => false | MamQueryOptions
}

/** @deprecated Use `MamQueryResult`. */
export type QueryResult = MamQueryResult

function findMamResult(element: Element): Element | undefined {
  return findChildElement(element, "result", Namespaces.MAM)
}

export function parseMamResult(element: Element): ArchivedMessage | undefined {
  const resultEl = element.tagName === "result" && element.getAttribute("xmlns") === Namespaces.MAM ? element : findMamResult(element)
  if (!resultEl) {
    return undefined
  }
  const archiveId = resultEl.getAttribute("id")
  if (!archiveId) {
    return undefined
  }
  const forwarded = parseForwarded(resultEl)
  if (forwarded?.stanza.tagName !== "message") {
    return undefined
  }
  const inner = forwarded.stanza

  return {
    archiveId,
    queryId: resultEl.getAttribute("queryid") ?? undefined,
    message: inner,
    ...(forwarded.delay ? { delay: forwarded.delay } : {}),
    from: inner.getAttribute("from") ?? undefined,
    to: inner.getAttribute("to") ?? undefined,
    id: inner.getAttribute("id") ?? undefined,
    type: inner.getAttribute("type") ?? undefined,
    body: getChildText(inner, "body"),
    rawResult: element,
  }
}

function toIsoString(value: Date | string | undefined): string | undefined {
  if (value === undefined) return undefined
  return value instanceof Date ? value.toISOString() : value
}

function buildMamFilterForm(options: MamQueryOptions): XmlElement | undefined {
  const hasFilter =
    options.with !== undefined ||
    options.start !== undefined ||
    options.end !== undefined ||
    options.beforeId !== undefined ||
    options.afterId !== undefined ||
    (options.ids !== undefined && options.ids.length > 0)

  if (!hasFilter) {
    return undefined
  }

  return buildSubmitForm(Namespaces.MAM, {
    with: options.with,
    start: toIsoString(options.start),
    end: toIsoString(options.end),
    "before-id": options.beforeId,
    "after-id": options.afterId,
    ids: options.ids,
  })
}

function matchesArchiveFrom(fromAttr: string | null, targetJid: string | undefined, selfJid: string | undefined): boolean {
  if (!fromAttr) {
    // Per RFC 6120 §8.1.2.1, servers may omit 'from' on IQ results from the user's own bare JID
    return !targetJid || (!!selfJid && getBareJidFromJid(targetJid) === getBareJidFromJid(selfJid))
  }
  if (!targetJid) {
    return !selfJid || getBareJidFromJid(fromAttr) === getBareJidFromJid(selfJid)
  }
  return fromAttr === targetJid
}

export class MessageArchiveManagementPlugin extends BaseXMPPPlugin {
  constructor(private xmpp: XMPPPluginAPI) {
    super()
  }

  query(options: MamQueryOptions, queryChildren: XmlElement[] = []): Promise<MamQueryResult> {
    const result: Element[] = []
    const messages: ArchivedMessage[] = []
    const id = crypto.randomUUID()
    const queryid = options.queryid ?? crypto.randomUUID()

    const rsmSet = buildRsmSet({
      max: options.max,
      before: options.before !== undefined ? options.before : !options.after ? true : undefined,
      after: options.after,
    })

    const filterForm = buildMamFilterForm(options)
    const children: XmlElement[] = [
      ...(filterForm ? [filterForm] : []),
      ...queryChildren,
      rsmSet,
      ...(options.flipPage ? [createElement("flip-page")] : []),
    ]

    const sharedPaginationFields: Omit<MamQueryOptions, "queryid" | "before" | "after"> = {
      jid: options.jid,
      max: options.max,
      ...(options.with !== undefined ? { with: options.with } : {}),
      ...(options.start !== undefined ? { start: options.start } : {}),
      ...(options.end !== undefined ? { end: options.end } : {}),
      ...(options.flipPage ? { flipPage: true } : {}),
    }

    const xmppRequest = this.xmpp.sendAsync(
      iqStanza("set", { to: options.jid, from: this.xmpp.jid, id }, queryStanzaPart({ xmlns: Namespaces.MAM, queryid }, children)),
      (e) => {
        if (e.tagName === "message") {
          const mamResult = findMamResult(e)
          if (mamResult?.getAttribute("queryid") === queryid) {
            result.push(e)
            const parsed = parseMamResult(e)
            if (parsed) {
              messages.push(parsed)
            }
          }
          return null
        }

        if (e.tagName === "iq" && e.getAttribute("id") === id && matchesArchiveFrom(e.getAttribute("from"), options.jid, this.xmpp.jid)) {
          if (e.getAttribute("type") === "error") {
            detectErrors(e)
          }
          const finElement = findChildElement(e, "fin", Namespaces.MAM)
          const set = finElement ? parseRsmSet(finElement) : undefined
          if (!finElement || !set) {
            throw new Error("expected a fin and set element in the last archive message")
          }

          const fin = {
            complete: finElement.getAttribute("complete") === "true",
          }

          const firstId = set.first ?? (result[0] ? (findMamResult(result[0])?.getAttribute("id") ?? undefined) : undefined)
          const lastId =
            set.last ?? (result.length > 0 ? (findMamResult(result[result.length - 1])?.getAttribute("id") ?? undefined) : undefined)

          return {
            results: result,
            messages,
            hasNextPage: !fin.complete,
            nextPageParams: () => {
              return !fin.complete && lastId ? { ...sharedPaginationFields, queryid: crypto.randomUUID(), after: lastId } : false
            },
            previousPageParams: () => {
              return !fin.complete && firstId ? { ...sharedPaginationFields, queryid: crypto.randomUUID(), before: firstId } : false
            },
            fin,
            set,
          }
        }
        return null
      }
    )
    return xmppRequest
  }
}
