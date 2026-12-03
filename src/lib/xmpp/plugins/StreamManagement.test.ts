import { describe, expect, it, vi } from "vitest"
import { parseXml } from "../../xml/parseXml"
import { render } from "../../xml/render"
import type { XmlElement } from "../../xml/xmlElement"
import { type XMPPConnection, XMPPConnectionState } from "../XMPPConnection"
import { StanzaError } from "../xmpp.errors"
import { incrementHandledCount, parseSmEnabled, parseSmFailed, SM_NAMESPACE, withStreamManagement } from "./StreamManagement"

function createMockConnection(features: { name: string; xmlns: string | null; value: ChildNode[] }[] = []) {
  const incomingHandlers: Array<{
    criteria: { tagName: string; xmlns?: string }[]
    callback: (e: Element) => void | XmlElement
  }> = []
  const outgoingHandlers: Array<{
    criteria: { tagName: string; xmlns?: string }[]
    callback: (e: XmlElement) => void
  }> = []
  const statusHandlers: Array<(status: XMPPConnectionState) => void> = []
  const sent: XmlElement[] = []
  let pendingMapper: ((e: Element) => unknown) | null = null
  let pendingResolve: ((v: unknown) => void) | null = null
  let pendingReject: ((err: unknown) => void) | null = null

  const connection = {
    context: { features },
    on(criteria: { tagName: string; xmlns?: string } | { tagName: string; xmlns?: string }[], callback: (e: Element) => void | XmlElement) {
      incomingHandlers.push({ criteria: Array.isArray(criteria) ? criteria : [criteria], callback })
      return () => {}
    },
    onOutgoingMessage(
      criteria: { tagName: string; xmlns?: string } | { tagName: string; xmlns?: string }[],
      callback: (e: XmlElement) => void
    ) {
      outgoingHandlers.push({ criteria: Array.isArray(criteria) ? criteria : [criteria], callback })
      return () => {}
    },
    onConnectionStatusChange(callback: (status: XMPPConnectionState) => void) {
      statusHandlers.push(callback)
      return () => {}
    },
    sendAsync<T>(stanza: XmlElement, mapper: (e: Element) => T | null) {
      sent.push(stanza)
      return new Promise<T>((resolve, reject) => {
        pendingMapper = mapper
        pendingResolve = resolve as (v: unknown) => void
        pendingReject = reject
      })
    },
  }

  const emitIncoming = (xml: string) => {
    const el = parseXml(xml)
    if (pendingMapper) {
      try {
        const mapped = pendingMapper(el)
        if (mapped !== null && mapped !== undefined) {
          const resolve = pendingResolve
          pendingMapper = null
          pendingResolve = null
          pendingReject = null
          resolve?.(mapped)
        }
      } catch (err) {
        const reject = pendingReject
        pendingMapper = null
        pendingResolve = null
        pendingReject = null
        reject?.(err)
      }
    }
    for (const { criteria, callback } of incomingHandlers) {
      const matched = criteria.some(({ tagName, xmlns }) => {
        const tagMatch = !tagName || el.tagName === tagName
        const xmlnsMatch = !xmlns || el.getAttribute("xmlns") === xmlns
        return tagMatch && xmlnsMatch
      })
      if (matched) {
        const reply = callback(el)
        if (reply) {
          sent.push(reply)
        }
      }
    }
  }

  const emitStatus = (status: XMPPConnectionState) => {
    for (const handler of statusHandlers) {
      handler(status)
    }
  }

  return { connection: connection as unknown as XMPPConnection, sent, emitIncoming, emitStatus }
}

describe("StreamManagement", () => {
  it("parses <enabled> with and without max/resume attributes", () => {
    expect(parseSmEnabled(parseXml(`<enabled xmlns="${SM_NAMESPACE}" id="sm-1" resume="true" max="300"/>`))).toEqual({
      enabled: true,
      resume: true,
      id: "sm-1",
      max: 300,
    })

    expect(parseSmEnabled(parseXml(`<enabled xmlns="${SM_NAMESPACE}"/>`))).toEqual({
      enabled: true,
      resume: false,
      id: undefined,
      max: undefined,
    })
  })

  it("parses <failed> stanza error conditions", () => {
    const err = parseSmFailed(
      parseXml(`<failed xmlns="${SM_NAMESPACE}"><unexpected-request xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></failed>`)
    )
    expect(err).toBeInstanceOf(StanzaError)
    expect(err.definedCondition).toBe("unexpected-request")
  })

  it("wraps handled stanza counts modulo 2^32", () => {
    expect(incrementHandledCount(0)).toBe(1)
    expect(incrementHandledCount(0xffffffff)).toBe(0)
  })

  it("counts message, iq, and presence stanzas (not query) and replies to <r/> with h", async () => {
    const { connection, sent, emitIncoming, emitStatus } = createMockConnection([{ name: "sm", xmlns: SM_NAMESPACE, value: [] }])
    withStreamManagement(connection)

    // Ignored before SM is enabled
    emitIncoming(`<message xmlns="jabber:client"><body>before</body></message>`)
    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(0)

    emitStatus(XMPPConnectionState.Connected)
    expect(render(sent[0])).toBe(`<enable xmlns="${SM_NAMESPACE}" resume="true"/>`)

    emitIncoming(`<enabled xmlns="${SM_NAMESPACE}" id="abc" resume="true"/>`)
    await Promise.resolve()

    emitIncoming(`<message xmlns="jabber:client"><body>hi</body></message>`)
    emitIncoming(`<iq xmlns="jabber:client" type="result" id="1"/>`)
    emitIncoming(`<presence xmlns="jabber:client"/>`)
    emitIncoming(`<query xmlns="jabber:iq:roster"/>`)

    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(2)
    expect(render(sent[1])).toBe(`<a xmlns="${SM_NAMESPACE}" h="3"/>`)

    // Does not respond after disconnect
    emitStatus(XMPPConnectionState.Disconnected)
    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(2)
  })

  it("handles <failed> response without unhandled rejection", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const { connection, sent, emitIncoming, emitStatus } = createMockConnection([{ name: "sm", xmlns: SM_NAMESPACE, value: [] }])
    withStreamManagement(connection)

    emitStatus(XMPPConnectionState.Connected)
    emitIncoming(`<failed xmlns="${SM_NAMESPACE}"><unexpected-request xmlns="urn:ietf:params:xml:ns:xmpp-stanzas"/></failed>`)
    await Promise.resolve()

    emitIncoming(`<r xmlns="${SM_NAMESPACE}"/>`)
    expect(sent).toHaveLength(1)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
