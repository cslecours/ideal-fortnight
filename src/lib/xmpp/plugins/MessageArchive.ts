import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { buildRsmSet, parseRsmSet, type RsmSet } from "../extensions/rsm"
import { getBareJidFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import { iqStanza, queryStanzaPart } from "../stanza"
import type { XMPPConnection } from "../XMPPConnection"
import { detectErrors } from "../xmpp.errors"

export type { RsmSet }

export interface QueryOptions {
  jid?: string
  queryid?: string
  before?: string
  after?: string
  max?: number
}

export interface QueryResult {
  results: Element[]
  fin: { complete: boolean }
  set: RsmSet
  hasNextPage: boolean
  nextPageParams: () => false | QueryOptions
  previousPageParams: () => false | QueryOptions
}

function findMamResult(element: Element): Element | undefined {
  return Array.from(element.childNodes).find(
    (node): node is Element => isElement(node) && node.tagName === "result" && node.getAttribute("xmlns") === Namespaces.MAM
  )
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

export class MessageArchiveManagementPlugin {
  constructor(private xmpp: XMPPConnection) {}

  query(options: QueryOptions, queryChildren: XmlElement[] = []): Promise<QueryResult> {
    const result: Element[] = []
    const id = crypto.randomUUID()
    const queryid = options.queryid ?? crypto.randomUUID()

    const rsmSet = buildRsmSet({
      max: options.max,
      before: options.before !== undefined ? options.before : !options.after ? true : undefined,
      after: options.after,
    })

    const xmppRequest = this.xmpp.sendAsync(
      iqStanza(
        "set",
        { to: options.jid, from: this.xmpp.jid, id },
        queryStanzaPart({ xmlns: Namespaces.MAM, queryid }, [...queryChildren, rsmSet])
      ),
      (e) => {
        if (e.tagName === "message") {
          const mamResult = findMamResult(e)
          if (mamResult?.getAttribute("queryid") === queryid) {
            result.push(e)
          }
          return null
        }

        if (e.tagName === "iq" && e.getAttribute("id") === id && matchesArchiveFrom(e.getAttribute("from"), options.jid, this.xmpp.jid)) {
          if (e.getAttribute("type") === "error") {
            detectErrors(e)
          }
          const finElement = e.getElementsByTagName("fin").item(0)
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
            hasNextPage: !fin.complete,
            nextPageParams: () => {
              return !fin.complete && lastId ? { jid: options.jid, queryid: crypto.randomUUID(), max: options.max, after: lastId } : false
            },
            previousPageParams: () => {
              return !fin.complete && firstId
                ? { jid: options.jid, queryid: crypto.randomUUID(), max: options.max, before: firstId }
                : false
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
