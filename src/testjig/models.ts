import type { ChatState, FileSharingAttachment, MessageProcessingHint, OobData, RosterItem } from "../lib/index"

export interface AuthProfile {
  url: string
  user: string
  password: string
  resource?: string
}

export type ConversationType = "chat" | "muc"

export interface ConversationTarget {
  type: ConversationType
  jid: string
}

export type DeliveryStatus = "sent" | "delivered" | "displayed" | "acknowledged"

export interface ChatMessageItem {
  /** Primary ID used for reactions, replies, edits, and retractions (originId ?? stanzaId ?? id). */
  id: string
  /** Stanza id attribute if present. */
  stanzaAttrId?: string
  /** XEP-0359 origin-id if present. */
  originId?: string
  /** XEP-0359 trusted stanza-id (or MAM archiveId). */
  stanzaId?: string
  stamp: Date
  from: string
  to?: string
  /** Display author (MUC nick for groupchat, or roster name / bare JID for 1:1). */
  authorLabel?: string
  /** XEP-0421 anonymous unique occupant ID for MUC messages. */
  occupantId?: string
  isGroupchat: boolean
  isFromMe: boolean
  body: string
  /** XEP-0393 `<unstyled/>` opt-out flag. */
  unstyled?: boolean
  edited?: boolean
  retracted?: boolean
  retractedAt?: Date
  /** XEP-0425 moderator JID when retracted by a MUC moderator. */
  moderatedBy?: string
  /** XEP-0425 moderation reason text. */
  moderationReason?: string
  /** XEP-0461 reply target info. */
  replyTo?: {
    id: string
    to?: string
  }
  /** XEP-0066 Out of Band Data attachment. */
  oob?: OobData
  /** XEP-0446 / 0447 / 0448 Stateless & Encrypted File Sharing attachments. */
  attachments?: FileSharingAttachment[]
  /** XEP-0444 reactions mapped by normalized sender key -> emojis chosen by that sender. */
  reactionsBySender: Record<string, string[]>
  /** XEP-0333 / XEP-0184 delivery/read status for outgoing messages. */
  deliveryStatus?: DeliveryStatus
  /** XEP-0334 hints present on the message. */
  hints?: MessageProcessingHint[]
  /** True when the message had `<private xmlns="urn:xmpp:carbons:2"/>`. */
  isPrivate?: boolean
  /** True when received via Message Carbons (XEP-0280). */
  fromCarbon?: boolean
  /** Raw XML string for inspection in the UI. */
  rawXml?: string
}

export interface RosterContactView extends RosterItem {
  presence: string
  status: string
  resourceCount: number
  avatarUrl?: string
  chatState?: ChatState
  isBlocked: boolean
  unreadCount: number
}

export interface RoomSidebarItem {
  jid: string
  name: string
  joined: boolean
  bookmarked: boolean
  autojoin: boolean
  nick?: string
  password?: string
  subject?: string
  occupantCount: number
  unreadCount: number
}

export interface XmlLogEntry {
  id: number
  direction: "in" | "out"
  tagName: string
  timestamp: Date
  xml: string
}

export interface PubSubLogEntry {
  id: number
  timestamp: Date
  type: string
  node: string
  from?: string
  summary: string
}

export interface SmSummary {
  enabled: boolean
  id?: string
  incoming: number
  outgoing: number
  unacked: number
  resumedCount: number
}

export interface PendingDirectInvite {
  roomJid: string
  from?: string
  reason?: string
  password?: string
}

export interface ComposerOptions {
  noStore: boolean
  noCopy: boolean
  privateCarbon: boolean
  unstyled: boolean
  encryptFile: boolean
}

export type ActiveMainView = "conversation" | "inspector"
export type InspectorTab = "tools" | "pubsub" | "disco" | "xml"
