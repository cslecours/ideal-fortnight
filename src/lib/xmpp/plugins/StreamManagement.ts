import { createElement } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import { Namespaces } from "../namespaces"
import { type XMPPConnection, XMPPConnectionState } from "../XMPPConnection"
import { type DefinedConditions, StanzaError } from "../xmpp.errors"

export const SM_NAMESPACE = "urn:xmpp:sm:3"

const STANZA_FILTERS = [{ tagName: "iq" }, { tagName: "presence" }, { tagName: "message" }]

export interface StreamManagementContext {
  enabled: boolean
  resume: boolean
  max: number | undefined
  id: string | undefined
}

export function incrementHandledCount(count: number): number {
  return (count + 1) >>> 0
}

export function parseSmEnabled(element: Element): StreamManagementContext {
  const maxAttr = element.getAttribute("max")
  const parsedMax = maxAttr !== null ? Number.parseInt(maxAttr, 10) : Number.NaN
  const resumeAttr = element.getAttribute("resume")
  return {
    enabled: true,
    resume: resumeAttr === "true" || resumeAttr === "1",
    id: element.getAttribute("id") ?? undefined,
    max: Number.isNaN(parsedMax) ? undefined : parsedMax,
  }
}

export function parseSmFailed(element: Element): StanzaError {
  const condition = Array.from(element.childNodes).find(
    (node): node is Element => isElement(node) && node.getAttribute("xmlns") === Namespaces.STANZAS && node.tagName !== "text"
  )?.tagName as DefinedConditions | undefined

  return new StanzaError("cancel", condition ?? "undefined-condition")
}

export const withStreamManagement = (connection: XMPPConnection) => {
  let smContext: StreamManagementContext = { enabled: false, resume: false, max: undefined, id: undefined }

  const counts = { incoming: 0, outgoing: 0 }
  connection.onOutgoingMessage(STANZA_FILTERS, () => {
    if (smContext.enabled) {
      counts.outgoing = incrementHandledCount(counts.outgoing)
    }
  })
  connection.on(STANZA_FILTERS, () => {
    if (smContext.enabled) {
      counts.incoming = incrementHandledCount(counts.incoming)
    }
  })

  connection.on({ tagName: "r", xmlns: SM_NAMESPACE }, (_e) => {
    if (!smContext.enabled) {
      return
    }
    return createElement("a", { xmlns: SM_NAMESPACE, h: counts.incoming.toString() })
  })

  connection.onConnectionStatusChange(async (status) => {
    if (status === XMPPConnectionState.Disconnected) {
      smContext = { ...smContext, enabled: false }
      return
    }

    if (status === XMPPConnectionState.Connected) {
      const canEnable = connection.context.features?.some((x) => x.xmlns === SM_NAMESPACE && x.name === "sm")
      if (!canEnable) return

      try {
        smContext = await connection.sendAsync(enableStreamManagement("true"), (e) => {
          if (e.getAttribute("xmlns") !== SM_NAMESPACE) {
            return null
          }
          if (e.tagName === "enabled") {
            counts.incoming = 0
            counts.outgoing = 0
            return parseSmEnabled(e)
          }
          if (e.tagName === "failed") {
            throw parseSmFailed(e)
          }
          return null
        })
      } catch (error) {
        smContext = { enabled: false, resume: false, max: undefined, id: undefined }
        console.error("Failed to enable Stream Management:", error)
      }
    }
  })
  return connection
}

function enableStreamManagement(resume: "true" | undefined): XmlElement {
  return createElement("enable", { xmlns: SM_NAMESPACE, resume: resume })
}

export function resumeStream(h: string, previd: string): XmlElement {
  return createElement("resume", { xmlns: SM_NAMESPACE, h: h, previd: previd })
}
