import { createElement as h } from "../../xml/createElement.js"
import { fromElement } from "../../xml/fromElement.js"
import { findChildElement, getChildElements, getChildText, isElement } from "../../xml/parseXml.js"
import type { XmlElement, XmlNode } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin, ListenerSet } from "../BasePlugin.js"
import type { Capabilities } from "../disco/caps/capabilities.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { type DiscoItem, discoInfoQueryStanza, discoItemsQueryStanza } from "../disco/discoElements.js"
import { fromDiscoResult } from "../disco/discoResult.js"
import { buildSubmitForm, type DataForm, parseDataForms } from "../extensions/dataForms.js"
import { type DelayInfo, parseDelay } from "../extensions/delay.js"
import { parseOccupantId } from "../extensions/occupantId.js"
import { type MessageModerationInfo, moderateMessageElement, parseRetraction } from "../extensions/retraction.js"
import { parseJid } from "../jid.js"
import { Namespaces } from "../namespaces.js"
import { pingElement } from "../plugins/PingPlugin.js"
import { type PresenceShow, parsePresence } from "../plugins/PresencePlugin.js"
import { presenceStanza, queryStanzaPart } from "../stanza.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { XMPPConnectionState } from "../XMPPConnection.js"
import { detectErrors, StanzaError } from "../xmpp.errors.js"
import type { RoomAffiliation } from "./queries.js"

// XEP-0045: Multi-User Chat — https://xmpp.org/extensions/xep-0045.html
// XEP-0249: Direct MUC Invitations — https://xmpp.org/extensions/xep-0249.html
// XEP-0410: MUC Self-Ping (Schrödinger's Chat) — https://xmpp.org/extensions/xep-0410.html
// XEP-0421: Anonymous unique occupant identifiers for MUCs — https://xmpp.org/extensions/xep-0421.html
// XEP-0425: Moderated Message Retraction — https://xmpp.org/extensions/xep-0425.html

export type MucAffiliation = "owner" | "admin" | "member" | "outcast" | "none"
export type MucRole = "moderator" | "participant" | "visitor" | "none"

export interface MucOccupant {
  nick: string
  occupantJid: string
  realJid?: string
  /** XEP-0421 anonymous unique occupant identifier (when supported by the room). */
  occupantId?: string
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
  /** True once the room has emitted a XEP-0421 `<occupant-id/>` or advertised `urn:xmpp:occupant-id:0`. */
  supportsOccupantId?: boolean
  occupants: Map<string, MucOccupant>
}

export interface MucMessage {
  roomJid: string
  nick?: string
  from: string
  id?: string
  /** XEP-0421 anonymous unique occupant identifier (when provided by the room). */
  occupantId?: string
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

export interface DirectMucInviteOptions {
  password?: string
  reason?: string
  continue?: boolean
  thread?: string
}

export interface DirectMucInvite {
  from?: string
  roomJid: string
  password?: string
  reason?: string
  continue?: boolean
  thread?: string
  raw: Element
}

export type MucSelfPingStatus = "joined" | "not-joined" | "unreachable" | "timeout"

export interface MucSelfPingOptions {
  /** Timeout for the self-ping IQ in ms (default: 10_000). */
  timeoutMs?: number
  /** Automatically attempt to rejoin the room when self-ping reports `"not-joined"` (default: plugin option or false). */
  autoRejoin?: boolean
  /** Join options passed to `joinRoom()` when `autoRejoin` triggers. */
  rejoinOptions?: MucJoinOptions
}

export interface MucSelfPingResult {
  roomJid: string
  nick: string
  status: MucSelfPingStatus
  rttMs?: number
  rejoined?: boolean
  error?: unknown
}

export interface MucModerationEvent {
  roomJid: string
  /** Target message stanza ID retracted by the moderator. */
  messageId: string
  moderated: MessageModerationInfo
  reason?: string
  isTombstone: boolean
  stamp?: Date
  raw: Element
}

const DEFAULT_JOIN_TIMEOUT_MS = 15_000
const DEFAULT_SELF_PING_TIMEOUT_MS = 10_000

const NOT_JOINED_CONDITIONS = new Set(["not-acceptable", "item-not-found", "gone", "forbidden", "registration-required"])

const JOINED_ERROR_CONDITIONS = new Set(["service-unavailable", "feature-not-implemented"])

/** Build a XEP-0249 `<x xmlns="jabber:x:conference" jid="..." .../>` direct MUC invitation element. */
export function directMucInviteElement(roomJid: string, options: DirectMucInviteOptions = {}): XmlElement {
  return h("x", {
    xmlns: Namespaces.CONFERENCE,
    jid: roomJid,
    ...(options.password !== undefined ? { password: options.password } : {}),
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
    ...(options.continue ? { continue: "true" } : {}),
    ...(options.thread !== undefined ? { thread: options.thread } : {}),
  })
}

/** Parse a XEP-0249 Direct MUC Invitation (`<x xmlns="jabber:x:conference" jid="..."/>`) from a `<message>` stanza. */
export function parseDirectMucInvite(message: Element): DirectMucInvite | undefined {
  if (message.tagName !== "message" || message.getAttribute("type") === "error") {
    return undefined
  }
  const xEl = findChildElement(message, "x", Namespaces.CONFERENCE)
  if (!xEl) {
    return undefined
  }
  const roomJid = xEl.getAttribute("jid")
  if (!roomJid) {
    return undefined
  }

  const from = message.getAttribute("from") ?? undefined
  const password = xEl.getAttribute("password") ?? undefined
  const reason = xEl.getAttribute("reason") ?? undefined
  const continueAttr = xEl.getAttribute("continue")
  const cont = continueAttr === "true" || continueAttr === "1"
  const thread = xEl.getAttribute("thread") ?? undefined

  return {
    ...(from !== undefined ? { from } : {}),
    roomJid,
    ...(password !== undefined ? { password } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(continueAttr !== null ? { continue: cont } : {}),
    ...(thread !== undefined ? { thread } : {}),
    raw: message,
  }
}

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

export interface MucPluginOptions {
  mucDomain?: string
  /** Optional DiscoPlugin to advertise XEP-0249 (`jabber:x:conference`) support. */
  disco?: DiscoPlugin
  /** Periodic XEP-0410 self-ping interval in ms across joined rooms (disabled when omitted or <= 0). */
  selfPingIntervalMs?: number
  /** Timeout per XEP-0410 self-ping IQ in ms (default: 10_000). */
  selfPingTimeoutMs?: number
  /** Automatically rejoin rooms when a XEP-0410 self-ping returns `"not-joined"` (default: false). */
  autoRejoinOnSelfPing?: boolean
  /** Optional clock source for deterministic self-ping RTT testing. */
  now?: () => number
}

export class MucPlugin extends BaseXMPPPlugin {
  private rooms = new Map<string, MucRoomState>()
  private messageListeners = new ListenerSet<[message: MucMessage]>()
  private subjectListeners = new ListenerSet<[roomJid: string, subject: string, fromNick?: string]>()
  private occupantListeners = new ListenerSet<[event: MucOccupantEvent]>()
  private directInviteListeners = new ListenerSet<[invite: DirectMucInvite]>()
  private moderationListeners = new ListenerSet<[event: MucModerationEvent]>()
  private selfPingListeners = new ListenerSet<[result: MucSelfPingResult]>()
  private selfPingTimer?: ReturnType<typeof setInterval>
  private selfPingInFlight = false
  private readonly selfPingTimeoutMs: number
  private readonly autoRejoinOnSelfPing: boolean
  private readonly now: () => number

  public constructor(
    private xmpp: XMPPPluginAPI,
    private options: MucPluginOptions = {}
  ) {
    super()
    this.selfPingTimeoutMs = options.selfPingTimeoutMs ?? DEFAULT_SELF_PING_TIMEOUT_MS
    this.autoRejoinOnSelfPing = options.autoRejoinOnSelfPing ?? false
    this.now = options.now ?? (() => Date.now())

    this.registerDiscoFeature(options.disco, Namespaces.CONFERENCE)

    this.addCleanup(
      this.xmpp.on({ tagName: "presence", xmlns: Namespaces.CLIENT }, (presence) => {
        this.handleMucPresence(presence)
      })
    )

    this.addCleanup(
      this.xmpp.on({ tagName: "message", xmlns: Namespaces.CLIENT }, (message) => {
        if (message.getAttribute("type") === "groupchat") {
          this.handleGroupchatMessage(message)
          return
        }
        const invite = parseDirectMucInvite(message)
        if (invite) {
          this.directInviteListeners.emit(invite)
        }
      })
    )

    this.addCleanup(
      this.xmpp.onConnectionStatusChange((status) => {
        if (status === XMPPConnectionState.Connected) {
          if (this.options.selfPingIntervalMs && this.options.selfPingIntervalMs > 0) {
            this.startSelfPing(this.options.selfPingIntervalMs)
          }
        } else if (
          status === XMPPConnectionState.Disconnected ||
          status === XMPPConnectionState.Disconnecting ||
          status === XMPPConnectionState.ConnectionFailed
        ) {
          this.stopSelfPing()
          if (status === XMPPConnectionState.Disconnected || status === XMPPConnectionState.ConnectionFailed) {
            this.rooms.clear()
          }
        }
      })
    )
  }

  private resolveMucDomain(override?: string): string {
    const domain = override ?? this.options.mucDomain ?? (this.xmpp.context.domain ? `conference.${this.xmpp.context.domain}` : undefined)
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
    const occupantId = parseOccupantId(presence)
    if (occupantId) {
      room.supportsOccupantId = true
    }

    const isSelf = mucUser.statusCodes.includes("110") || nick === room.nick
    const occupant: MucOccupant = {
      nick,
      occupantJid: from,
      ...(mucUser.realJid ? { realJid: mucUser.realJid } : {}),
      ...(occupantId ? { occupantId } : {}),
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
      this.occupantListeners.emit({ roomJid, type: "left", occupant })
      return
    }

    const existed = room.occupants.has(nick)
    room.occupants.set(nick, occupant)
    if (isSelf) {
      room.joined = true
      room.nick = nick
    }
    this.occupantListeners.emit({ roomJid, type: existed ? "updated" : "joined", occupant })
  }

  private handleGroupchatMessage(message: Element) {
    const from = message.getAttribute("from")
    if (!from) return
    const { bare: roomJid, resource: nick } = parseJid(from)

    const body = getChildText(message, "body")
    const subject = getChildText(message, "subject")
    const delay = parseDelay(message)
    const occupantId = parseOccupantId(message)

    const room = this.rooms.get(roomJid)
    if (occupantId && room) {
      room.supportsOccupantId = true
    }

    if (subject !== undefined && body === undefined) {
      if (room) {
        room.subject = subject
      }
      this.subjectListeners.emit(roomJid, subject, nick)
    }

    // XEP-0425 §4.2: live moderated retraction broadcasts MUST come from the bare room JID (no resource/nick)
    const retraction = parseRetraction(message)
    if (retraction?.moderated && !nick) {
      this.moderationListeners.emit({
        roomJid,
        messageId: retraction.id,
        moderated: retraction.moderated,
        ...(retraction.reason !== undefined ? { reason: retraction.reason } : {}),
        isTombstone: retraction.isTombstone,
        ...(retraction.stamp ? { stamp: retraction.stamp } : {}),
        raw: message,
      })
    }

    const mucMsg: MucMessage = {
      roomJid,
      ...(nick ? { nick } : {}),
      from,
      id: message.getAttribute("id") ?? undefined,
      ...(occupantId ? { occupantId } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(subject !== undefined ? { subject } : {}),
      ...(delay ? { delay } : {}),
      raw: message,
    }

    this.messageListeners.emit(mucMsg)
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

  /** Send a XEP-0045 mediated MUC invitation via the room. */
  inviteUser(roomJid: string, userJid: string, reason?: string): void {
    const invite = h("invite", { to: userJid }, reason ? h("reason", {}, reason) : undefined)
    this.xmpp.sendMessage({ to: roomJid, type: "normal" }, h("x", { xmlns: Namespaces.MUC_USER }, invite))
  }

  /** Send a XEP-0249 Direct MUC Invitation directly to `userJid`. */
  sendDirectInvite(roomJid: string, userJid: string, options: DirectMucInviteOptions = {}): void {
    this.xmpp.sendMessage({ to: userJid, type: "normal" }, directMucInviteElement(roomJid, options))
  }

  /**
   * Request a MUC room to retract a message as a moderator (XEP-0425).
   * `stanzaId` MUST be the room-assigned XEP-0359 `<stanza-id/>` of the target message.
   */
  async moderateMessage(roomJid: string, stanzaId: string, reason?: string): Promise<void> {
    await this.xmpp.sendIq("set", { to: roomJid }, moderateMessageElement(stanzaId, reason))
  }

  /**
   * Send a XEP-0410 MUC Self-Ping (`<ping xmlns="urn:xmpp:ping"/>`) to our occupant JID
   * in `roomJid` to verify whether we are still joined.
   */
  async selfPing(roomJid: string, options: MucSelfPingOptions = {}): Promise<MucSelfPingResult> {
    const room = this.rooms.get(roomJid)
    if (!room) {
      throw new Error(`Not joined to room ${roomJid}`)
    }
    const nick = room.nick
    const target = `${roomJid}/${nick}`
    const timeoutMs = options.timeoutMs ?? this.selfPingTimeoutMs
    const autoRejoin = options.autoRejoin ?? this.autoRejoinOnSelfPing
    const startedAt = this.now()

    let result: MucSelfPingResult
    try {
      await this.xmpp.sendIq("get", { to: target }, pingElement(), timeoutMs)
      result = {
        roomJid,
        nick,
        status: "joined",
        rttMs: Math.max(0, this.now() - startedAt),
      }
    } catch (error) {
      if (error instanceof StanzaError) {
        if (JOINED_ERROR_CONDITIONS.has(error.definedCondition)) {
          // XEP-0410 §4.1: service-unavailable / feature-not-implemented proves our occupant JID is still joined
          result = {
            roomJid,
            nick,
            status: "joined",
            rttMs: Math.max(0, this.now() - startedAt),
          }
        } else if (NOT_JOINED_CONDITIONS.has(error.definedCondition)) {
          room.joined = false
          result = {
            roomJid,
            nick,
            status: "not-joined",
            error,
          }
        } else {
          result = {
            roomJid,
            nick,
            status: "unreachable",
            error,
          }
        }
      } else {
        result = {
          roomJid,
          nick,
          status: "timeout",
          error,
        }
      }
    }

    if (result.status === "not-joined" && autoRejoin) {
      try {
        await this.joinRoom(roomJid, nick, options.rejoinOptions)
        result.rejoined = true
      } catch (rejoinError) {
        result.rejoined = false
        result.error = rejoinError
      }
    }

    this.selfPingListeners.emit(result)
    return result
  }

  /** Send XEP-0410 self-pings to all currently tracked joined rooms. */
  async selfPingAll(options: MucSelfPingOptions = {}): Promise<MucSelfPingResult[]> {
    const joinedRooms = this.getJoinedRooms()
    const results: MucSelfPingResult[] = []
    for (const room of joinedRooms) {
      results.push(await this.selfPing(room.jid, options))
    }
    return results
  }

  /** Start periodic XEP-0410 self-pings across all joined rooms. */
  startSelfPing(intervalMs = this.options.selfPingIntervalMs): void {
    if (!intervalMs || intervalMs <= 0) {
      return
    }
    this.stopSelfPing()
    this.selfPingTimer = setInterval(() => {
      if (this.selfPingInFlight) return
      this.selfPingInFlight = true
      void this.selfPingAll().finally(() => {
        this.selfPingInFlight = false
      })
    }, intervalMs)
  }

  /** Stop periodic XEP-0410 self-pings. */
  stopSelfPing(): void {
    if (this.selfPingTimer !== undefined) {
      clearInterval(this.selfPingTimer)
      this.selfPingTimer = undefined
    }
    this.selfPingInFlight = false
  }

  get isSelfPingRunning(): boolean {
    return this.selfPingTimer !== undefined
  }

  /** Find an occupant in `roomJid` by their XEP-0421 anonymous `occupantId`. */
  findOccupantById(roomJid: string, occupantId: string): MucOccupant | undefined {
    const room = this.rooms.get(roomJid)
    if (!room) return undefined
    for (const occupant of room.occupants.values()) {
      if (occupant.occupantId === occupantId) {
        return occupant
      }
    }
    return undefined
  }

  getRoom(roomJid: string): MucRoomState | undefined {
    return this.rooms.get(roomJid)
  }

  getJoinedRooms(): MucRoomState[] {
    return Array.from(this.rooms.values()).filter((r) => r.joined)
  }

  onMessage(callback: (message: MucMessage) => void): () => void {
    return this.messageListeners.add(callback)
  }

  onSubjectChange(callback: (roomJid: string, subject: string, fromNick?: string) => void): () => void {
    return this.subjectListeners.add(callback)
  }

  onOccupantChange(callback: (event: MucOccupantEvent) => void): () => void {
    return this.occupantListeners.add(callback)
  }

  onDirectInvite(callback: (invite: DirectMucInvite) => void): () => void {
    return this.directInviteListeners.add(callback)
  }

  onMessageModerated(callback: (event: MucModerationEvent) => void): () => void {
    return this.moderationListeners.add(callback)
  }

  onSelfPing(callback: (result: MucSelfPingResult) => void): () => void {
    return this.selfPingListeners.add(callback)
  }

  async getRoomOccupants(roomJid: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to: roomJid }, discoItemsQueryStanza())
    const queryEl = findChildElement(result, "query", Namespaces.DISCO_ITEMS)
    return queryEl ? getChildElements(queryEl, "item").map((t) => fromElement<DiscoItem>(t, false)) : []
  }

  /**
   * Query publicly available rooms on the MUC service.
   */
  async getRooms(mucDomain?: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to: this.resolveMucDomain(mucDomain) }, discoItemsQueryStanza())
    const queryEl = findChildElement(result, "query", Namespaces.DISCO_ITEMS)
    return queryEl ? getChildElements(queryEl, "item").map((t) => fromElement<DiscoItem>(t, false)) : []
  }

  async getByAffiliation(roomJid: string, affiliation: RoomAffiliation) {
    return await this.xmpp.sendIq("get", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_ADMIN }, h("item", { affiliation })))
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
    const caps = fromDiscoResult(result)
    const room = this.rooms.get(roomJid)
    if (room && caps.features?.includes(Namespaces.OCCUPANT_ID)) {
      room.supportsOccupantId = true
    }
    return caps
  }

  async getRoomConfigForm(roomJid: string): Promise<DataForm | undefined> {
    const result = await this.xmpp.sendIq("get", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }))
    return parseDataForms(result)[0]
  }

  async createInstantRoom(roomJid: string): Promise<void> {
    await this.xmpp.sendIq(
      "set",
      { to: roomJid },
      queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }, h("x", { type: "submit", xmlns: Namespaces.DATA }))
    )
  }

  async configureRoom(roomJid: string, config: Record<string, string | string[] | boolean | undefined>): Promise<void> {
    const form = buildSubmitForm(Namespaces.MUC_ROOMCONF, config)
    await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }, form))
  }

  async setRole(roomJid: string, nick: string, role: MucRole, reason?: string): Promise<void> {
    const item = h("item", { nick, role }, reason ? h("reason", {}, reason) : undefined)
    await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_ADMIN }, item))
  }

  async setAffiliation(roomJid: string, jid: string, affiliation: MucAffiliation, reason?: string): Promise<void> {
    const item = h("item", { jid, affiliation }, reason ? h("reason", {}, reason) : undefined)
    await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_ADMIN }, item))
  }

  async destroyRoom(roomJid: string, reason?: string, alternateJid?: string): Promise<void> {
    const destroyEl = h("destroy", { jid: alternateJid }, reason ? h("reason", {}, reason) : undefined)
    await this.xmpp.sendIq("set", { to: roomJid }, queryStanzaPart({ xmlns: Namespaces.MUC_OWNER }, destroyEl))
    this.rooms.delete(roomJid)
  }

  protected override onDispose(): void {
    this.stopSelfPing()
    this.messageListeners.clear()
    this.subjectListeners.clear()
    this.occupantListeners.clear()
    this.directInviteListeners.clear()
    this.moderationListeners.clear()
    this.selfPingListeners.clear()
    this.rooms.clear()
  }
}
