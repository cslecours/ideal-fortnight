import { createElement as h } from "../../xml/createElement"
import { fromElement } from "../../xml/fromElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement, XmlNode } from "../../xml/xmlElement"
import type { Capabilities } from "../disco/caps/capabilities"
import { type DiscoItem, discoInfoQueryStanza, discoItemsQueryStanza } from "../disco/discoElements"
import { fromDiscoResult } from "../disco/discoResult"
import { buildSubmitForm, type DataForm, parseDataForms } from "../extensions/dataForms"
import { type DelayInfo, parseDelay } from "../extensions/delay"
import { parseJid } from "../jid"
import { Namespaces } from "../namespaces"
import { type PresenceShow, parsePresence } from "../presence/PresencePlugin"
import { presenceStanza, queryStanzaPart } from "../stanza"
import type { XMPPPluginAPI } from "../XMPP.api"
import { XMPPConnectionState } from "../XMPPConnection"
import { detectErrors } from "../xmpp.errors"
import type { RoomAffiliation } from "./queries"

// XEP-0045: Multi-User Chat — https://xmpp.org/extensions/xep-0045.html

export type MucAffiliation = "owner" | "admin" | "member" | "outcast" | "none"
export type MucRole = "moderator" | "participant" | "visitor" | "none"

export interface MucOccupant {
  nick: string
  occupantJid: string
  realJid?: string
  affiliation: MucAffiliation
  role: MucRole
  show?: PresenceShow
  status?: string
  isSelf: boolean
  statusCodes: string[]
}

export interface MucRoomState {
  jid: string
  nick: string
  joined: boolean
  subject?: string
  occupants: Map<string, MucOccupant>
}

export interface MucMessage {
  roomJid: string
  nick?: string
  from: string
  id?: string
  body?: string
  subject?: string
  delay?: DelayInfo
  raw: Element
}

export interface MucJoinOptions {
  password?: string
  history?: {
    maxchars?: number
    maxstanzas?: number
    seconds?: number
    since?: Date | string
  }
  timeoutMs?: number
}

export interface MucOccupantEvent {
  roomJid: string
  type: "joined" | "updated" | "left"
  occupant: MucOccupant
}

const DEFAULT_JOIN_TIMEOUT_MS = 15_000

function parseMucUserExtension(presence: Element):
  | {
      affiliation: MucAffiliation
      role: MucRole
      realJid?: string
      newNick?: string
      statusCodes: string[]
    }
  | undefined {
  const xEl = Array.from(presence.childNodes).find(
    (n): n is Element => isElement(n) && n.tagName === "x" && n.getAttribute("xmlns") === Namespaces.MUC_USER
  )
  if (!xEl) {
    return undefined
  }
  const itemEl = Array.from(xEl.childNodes).find((n): n is Element => isElement(n) && n.tagName === "item")
  const statusCodes = Array.from(xEl.childNodes)
    .filter((n): n is Element => isElement(n) && n.tagName === "status")
    .map((s) => s.getAttribute("code") ?? "")
    .filter(Boolean)

  return {
    affiliation: (itemEl?.getAttribute("affiliation") ?? "none") as MucAffiliation,
    role: (itemEl?.getAttribute("role") ?? "none") as MucRole,
    realJid: itemEl?.getAttribute("jid") ?? undefined,
    newNick: itemEl?.getAttribute("nick") ?? undefined,
    statusCodes,
  }
}

export class MucPlugin {
  private rooms = new Map<string, MucRoomState>()
  private messageListeners = new Set<(message: MucMessage) => void>()
  private subjectListeners = new Set<(roomJid: string, subject: string, fromNick?: string) => void>()
  private occupantListeners = new Set<(event: MucOccupantEvent) => void>()
  private cleanups: Array<() => void> = []

  public constructor(
    private xmpp: XMPPPluginAPI,
    private context: { mucDomain?: string } = {}
  ) {
    this.cleanups.push(
      this.xmpp.on({ tagName: "presence", xmlns: Namespaces.CLIENT }, (presence) => {
        this.handleMucPresence(presence)
      })
    )

    this.cleanups.push(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (message) => {
        if (message.getAttribute("type") !== "groupchat") {
          return
        }
        this.handleGroupchatMessage(message)
      })
    )

    this.cleanups.push(
      this.xmpp.onConnectionStatusChange((status) => {
        if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
          this.rooms.clear()
        }
      })
    )
  }

  private resolveMucDomain(override?: string): string {
    const domain = override ?? this.context.mucDomain ?? (this.xmpp.context.domain ? `conference.${this.xmpp.context.domain}` : undefined)
    if (!domain) {
      throw new Error("MUC domain is not configured")
    }
    return domain
  }

  private handleMucPresence(presence: Element) {
    const from = presence.getAttribute("from")
    if (!from) return
    const { bare: roomJid, resource: nick } = parseJid(from)
    if (!nick) return

    const room = this.rooms.get(roomJid)
    if (!room) return

    const mucUser = parseMucUserExtension(presence)
    if (!mucUser) return

    const basePresence = parsePresence(presence)
    const isSelf = mucUser.statusCodes.includes("110") || nick === room.nick
    const occupant: MucOccupant = {
      nick,
      occupantJid: from,
      ...(mucUser.realJid ? { realJid: mucUser.realJid } : {}),
      affiliation: mucUser.affiliation,
      role: mucUser.role,
      ...(basePresence?.show ? { show: basePresence.show } : {}),
      ...(basePresence?.status ? { status: basePresence.status } : {}),
      isSelf,
      statusCodes: mucUser.statusCodes,
    }

    if (presence.getAttribute("type") === "unavailable") {
      room.occupants.delete(nick)
      // XEP-0045 §7.6: code 303 indicates a nickname change; room remains joined under newNick
      if (isSelf && mucUser.statusCodes.includes("303") && mucUser.newNick) {
        room.nick = mucUser.newNick
      } else if (isSelf) {
        room.joined = false
        this.rooms.delete(roomJid)
      }
      for (const listener of this.occupantListeners) {
        listener({ roomJid, type: "left", occupant })
      }
      return
    }

    const existed = room.occupants.has(nick)
    room.occupants.set(nick, occupant)
    if (isSelf) {
      room.joined = true
      room.nick = nick
    }
    for (const listener of this.occupantListeners) {
      listener({ roomJid, type: existed ? "updated" : "joined", occupant })
    }
  }

  private handleGroupchatMessage(message: Element) {
    const from = message.getAttribute("from")
    if (!from) return
    const { bare: roomJid, resource: nick } = parseJid(from)

    const bodyEl = Array.from(message.childNodes).find((n): n is Element => isElement(n) && n.tagName === "body")
    const subjectEl = Array.from(message.childNodes).find((n): n is Element => isElement(n) && n.tagName === "subject")
    const body = bodyEl?.textContent ?? undefined
    const subject = subjectEl?.textContent ?? undefined
    const delay = parseDelay(message)

    if (subject !== undefined && body === undefined) {
      const room = this.rooms.get(roomJid)
      if (room) {
        room.subject = subject
      }
      for (const listener of this.subjectListeners) {
        listener(roomJid, subject, nick)
      }
    }

    const mucMsg: MucMessage = {
      roomJid,
      ...(nick ? { nick } : {}),
      from,
      id: message.getAttribute("id") ?? undefined,
      ...(body !== undefined ? { body } : {}),
      ...(subject !== undefined ? { subject } : {}),
      ...(delay ? { delay } : {}),
      raw: message,
    }

    for (const listener of this.messageListeners) {
      listener(mucMsg)
    }
  }

  async joinRoom(roomJid: string, nick: string, options: MucJoinOptions = {}): Promise<MucRoomState> {
    const target = `${roomJid}/${nick}`
    const roomState: MucRoomState = {
      jid: roomJid,
      nick,
      joined: false,
      occupants: new Map(),
    }
    this.rooms.set(roomJid, roomState)

    const xChildren: XmlElement[] = []
    if (options.password) {
      xChildren.push(h("password", {}, options.password))
    }
    if (options.history) {
      const { maxchars, maxstanzas, seconds, since } = options.history
      xChildren.push(
        h("history", {
          maxchars: maxchars !== undefined ? `${maxchars}` : undefined,
          maxstanzas: maxstanzas !== undefined ? `${maxstanzas}` : undefined,
          seconds: seconds !== undefined ? `${seconds}` : undefined,
          since: since !== undefined ? (since instanceof Date ? since.toISOString() : since) : undefined,
        })
      )
    }

    const joinPresence = presenceStanza(
      { to: target, ...(this.xmpp.jid ? { from: this.xmpp.jid } : {}) },
      h("x", { xmlns: Namespaces.MUC }, xChildren.length > 0 ? xChildren : undefined)
    )

    try {
      await this.xmpp.sendAsync(
        joinPresence,
        (el) => {
          if (el.tagName !== "presence") return null
          const from = el.getAttribute("from")
          if (!from || parseJid(from).bare !== roomJid) return null

          if (el.getAttribute("type") === "error") {
            detectErrors(el)
          }

          const mucUser = parseMucUserExtension(el)
          if (!mucUser) return null

          // Self-presence (status 110 or matching our requested nick) signals end of initial occupant list
          if (mucUser.statusCodes.includes("110") || parseJid(from).resource === nick) {
            return true
          }
          return null
        },
        options.timeoutMs ?? DEFAULT_JOIN_TIMEOUT_MS
      )

      roomState.joined = true
      return roomState
    } catch (error) {
      this.rooms.delete(roomJid)
      throw error
    }
  }

  leaveRoom(roomJid: string, status?: string): void {
    const room = this.rooms.get(roomJid)
    if (!room) return
    this.xmpp.sendPresence({ to: `${roomJid}/${room.nick}`, type: "unavailable" }, status ? h("status", {}, status) : undefined)
    room.joined = false
    this.rooms.delete(roomJid)
  }

  async changeNick(roomJid: string, newNick: string, timeoutMs = DEFAULT_JOIN_TIMEOUT_MS): Promise<MucRoomState> {
    const room = this.rooms.get(roomJid)
    if (!room) {
      throw new Error(`Not joined to room ${roomJid}`)
    }
    const target = `${roomJid}/${newNick}`
    await this.xmpp.sendAsync(
      presenceStanza({ to: target, ...(this.xmpp.jid ? { from: this.xmpp.jid } : {}) }),
      (el) => {
        if (el.tagName !== "presence") return null
        const from = el.getAttribute("from")
        if (!from || parseJid(from).bare !== roomJid) return null
        if (el.getAttribute("type") === "error") {
          detectErrors(el)
        }
        const mucUser = parseMucUserExtension(el)
        if (
          mucUser &&
          el.getAttribute("type") !== "unavailable" &&
          (mucUser.statusCodes.includes("110") || parseJid(from).resource === newNick)
        ) {
          return true
        }
        return null
      },
      timeoutMs
    )
    room.nick = newNick
    return room
  }

  sendMessage(roomJid: string, body: string, extraChildren: (XmlElement | string)[] = [], id?: string): void {
    const children: XmlNode = extraChildren.length > 0 ? [h("body", {}, body), ...extraChildren] : h("body", {}, body)
    this.xmpp.sendMessage({ to: roomJid, type: "groupchat", ...(id ? { id } : {}) }, children)
  }

  sendPrivateMessage(roomJid: string, nick: string, body: string): void {
    this.xmpp.sendMessage({ to: `${roomJid}/${nick}`, type: "chat" }, h("body", {}, body))
  }

  setSubject(roomJid: string, subject: string): void {
    this.xmpp.sendMessage({ to: roomJid, type: "groupchat" }, h("subject", {}, subject))
  }

  inviteUser(roomJid: string, userJid: string, reason?: string): void {
    const invite = h("invite", { to: userJid }, reason ? h("reason", {}, reason) : undefined)
    this.xmpp.sendMessage({ to: roomJid, type: "normal" }, h("x", { xmlns: Namespaces.MUC_USER }, invite))
  }

  getRoom(roomJid: string): MucRoomState | undefined {
    return this.rooms.get(roomJid)
  }

  getJoinedRooms(): MucRoomState[] {
    return Array.from(this.rooms.values()).filter((r) => r.joined)
  }

  onMessage(callback: (message: MucMessage) => void): () => void {
    this.messageListeners.add(callback)
    return () => {
      this.messageListeners.delete(callback)
    }
  }

  onSubjectChange(callback: (roomJid: string, subject: string, fromNick?: string) => void): () => void {
    this.subjectListeners.add(callback)
    return () => {
      this.subjectListeners.delete(callback)
    }
  }

  onOccupantChange(callback: (event: MucOccupantEvent) => void): () => void {
    this.occupantListeners.add(callback)
    return () => {
      this.occupantListeners.delete(callback)
    }
  }

  async getRoomOccupants(roomJid: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to: roomJid }, discoItemsQueryStanza())
    detectErrors(result)
    return Array.from(result.getElementsByTagName("item")).map((t) => fromElement<DiscoItem>(t, false))
  }

  /**
   * Query publicly available rooms on the MUC service.
   */
  async getRooms(mucDomain?: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to: this.resolveMucDomain(mucDomain) }, discoItemsQueryStanza())
    detectErrors(result)
    return Array.from(result.getElementsByTagName("item")).map((t) => fromElement<DiscoItem>(t, false))
  }

  async getByAffiliation(roomJid: string, affiliation: RoomAffiliation) {
    const result = await this.xmpp.sendIq(
      "get",
      { to: roomJid },
      queryStanzaPart({ xmlns: Namespaces.MUC_ADMIN }, h("item", { affiliation }))
    )
    detectErrors(result)
    return result
  }

  async getRoomMembers(roomJid: string) {
    return Promise.allSettled([
      this.getByAffiliation(roomJid, "member"),
      this.getByAffiliation(roomJid, "owner"),
      this.getByAffiliation(roomJid, "admin"),
    ])
  }

  async getRoomInfo(roomJid: string): Promise<Capabilities> {
    const result = await this.xmpp.sendIq("get", { to: roomJid }, discoInfoQueryStanza())
    detectErrors(result)
    return fromDiscoResult(result)
  }

  async getRoomConfigForm(roomJid: string): Promise<DataForm | undefined> {
    const result = await this.xmpp.sendIq("get", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }))
    detectErrors(result)
    return parseDataForms(result)[0]
  }

  async createInstantRoom(roomJid: string): Promise<void> {
    const result = await this.xmpp.sendIq(
      "set",
      { to: roomJid },
      queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }, h("x", { type: "submit", xmlns: Namespaces.DATA }))
    )
    detectErrors(result)
  }

  async configureRoom(roomJid: string, config: Record<string, string | string[] | boolean | undefined>): Promise<void> {
    const form = buildSubmitForm(Namespaces.MUC_ROOMCONF, config)
    const result = await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }, form))
    detectErrors(result)
  }

  async setRole(roomJid: string, nick: string, role: MucRole, reason?: string): Promise<void> {
    const item = h("item", { nick, role }, reason ? h("reason", {}, reason) : undefined)
    const result = await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_ADMIN }, item))
    detectErrors(result)
  }

  async setAffiliation(roomJid: string, jid: string, affiliation: MucAffiliation, reason?: string): Promise<void> {
    const item = h("item", { jid, affiliation }, reason ? h("reason", {}, reason) : undefined)
    const result = await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_ADMIN }, item))
    detectErrors(result)
  }

  async destroyRoom(roomJid: string, reason?: string, alternateJid?: string): Promise<void> {
    const destroyEl = h("destroy", { jid: alternateJid }, reason ? h("reason", {}, reason) : undefined)
    const result = await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }, destroyEl))
    detectErrors(result)
    this.rooms.delete(roomJid)
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.messageListeners.clear()
    this.subjectListeners.clear()
    this.occupantListeners.clear()
    this.rooms.clear()
  }
}
