import {
  getBareJidFromJid,
  getResourceFromJid,
  getTrustedStanzaId,
  isElement,
  isUnstyledMessage,
  isValidCorrectionSender,
  Namespaces,
  parseDelay,
  parseFallbacks,
  parseFileSharing,
  parseHints,
  parseMessageCorrection,
  parseOccupantId,
  parseOob,
  parseReactions,
  parseReply,
  parseRetraction,
  parseStanzaIds,
  stripFallbackBody,
} from "../lib/index"
import type { ChatMessageItem, DeliveryStatus } from "./models"

const DELIVERY_RANK: Record<DeliveryStatus, number> = {
  sent: 1,
  delivered: 2,
  displayed: 3,
  acknowledged: 4,
}

export function conversationKey(type: "chat" | "muc", jid: string): string {
  return `${type}:${getBareJidFromJid(jid)}`
}

export function matchesMessageId(msg: ChatMessageItem, targetId: string): boolean {
  return msg.id === targetId || msg.stanzaAttrId === targetId || msg.originId === targetId || msg.stanzaId === targetId
}

export function findMessageById(messages: ChatMessageItem[], targetId: string): number {
  return messages.findIndex((m) => matchesMessageId(m, targetId))
}

function normalizeSenderKey(from: string, isGroupchat: boolean): string {
  return isGroupchat ? from : getBareJidFromJid(from)
}

function hasPrivateCarbonElement(message: Element): boolean {
  return Array.from(message.childNodes).some(
    (n) => isElement(n) && n.tagName === "private" && n.getAttribute("xmlns") === Namespaces.CARBONS
  )
}

export interface IngestContext {
  ownJid: string
  /** Bare JID of the room (for MUC) or our own bare JID (for 1:1) used for XEP-0359 trusted stanza-id. */
  archiveJid: string
  isGroupchat: boolean
  /** Our own MUC nickname when `isGroupchat` is true. */
  ownNick?: string
  /** Optional archiveId from MAM `<result id="..."/>`. */
  archiveId?: string
  /** Optional override timestamp (e.g. from MAM/Carbon `<delay/>`). */
  delayStamp?: Date
  /** Mark whether this came from XEP-0280 Message Carbons. */
  fromCarbon?: boolean
  /** Raw XML string for inspector tooltip/modal. */
  rawXml?: string
}

/**
 * Ingest an incoming, carbon, outgoing, or MAM-archived `<message>` element into a conversation timeline.
 * Handles XEP-0359 deduplication, XEP-0308 corrections, XEP-0444 reactions, XEP-0424 retractions/tombstones,
 * XEP-0461 replies + XEP-0428 fallbacks, XEP-0066 OOB attachments, and XEP-0334 hints.
 */
export function ingestMessageElement(messages: ChatMessageItem[], message: Element, ctx: IngestContext): ChatMessageItem[] {
  const from = message.getAttribute("from") ?? ctx.ownJid
  const to = message.getAttribute("to") ?? undefined
  const ownBare = getBareJidFromJid(ctx.ownJid)
  const isFromMe = ctx.isGroupchat ? Boolean(ctx.ownNick && getResourceFromJid(from) === ctx.ownNick) : getBareJidFromJid(from) === ownBare

  // 1. Check XEP-0444 Reactions (typically body-less)
  const reactions = parseReactions(message)
  if (reactions) {
    const idx = findMessageById(messages, reactions.id)
    if (idx === -1) {
      return messages
    }
    const target = messages[idx]
    const senderKey = normalizeSenderKey(reactions.from ?? from, ctx.isGroupchat)
    const updatedMap = { ...target.reactionsBySender }
    if (reactions.reactions.length === 0) {
      delete updatedMap[senderKey]
    } else {
      // Deduplicate emoji list from a single sender
      updatedMap[senderKey] = Array.from(new Set(reactions.reactions))
    }
    const next = messages.slice()
    next[idx] = { ...target, reactionsBySender: updatedMap }
    return next
  }

  // 2. Check XEP-0424 Retraction & XEP-0425 Moderated Retraction (live `<retract/>` or MAM `<retracted/>` tombstone)
  const retraction = parseRetraction(message)
  if (retraction && !retraction.isTombstone) {
    const idx = findMessageById(messages, retraction.id)
    if (idx === -1) {
      return messages
    }
    const target = messages[idx]
    const retractFrom = retraction.from ?? from
    const retractOccupantId = parseOccupantId(message)
    const isBareRoomModeration = Boolean(ctx.isGroupchat && retraction.moderated && !getResourceFromJid(retractFrom))

    if (
      !isBareRoomModeration &&
      !isValidCorrectionSender(target.from, retractFrom, {
        isGroupchat: ctx.isGroupchat,
        originalOccupantId: target.occupantId,
        correctionOccupantId: retractOccupantId,
      })
    ) {
      return messages
    }
    const next = messages.slice()
    next[idx] = {
      ...target,
      body: "",
      oob: undefined,
      attachments: undefined,
      retracted: true,
      retractedAt: ctx.delayStamp ?? parseDelay(message)?.stamp ?? new Date(),
      ...(retraction.moderated ? { moderatedBy: retraction.moderated.by ?? getBareJidFromJid(retractFrom) } : {}),
      ...(retraction.reason !== undefined ? { moderationReason: retraction.reason } : {}),
    }
    return next
  }

  // 3. Check XEP-0308 Last Message Correction (with XEP-0421 occupant-id support)
  const correction = parseMessageCorrection(message)
  if (correction && correction.body !== undefined) {
    const idx = findMessageById(messages, correction.replaceId)
    if (idx !== -1) {
      const target = messages[idx]
      const correctionFrom = correction.from ?? from
      const correctionOccupantId = parseOccupantId(message)
      if (
        !isValidCorrectionSender(target.from, correctionFrom, {
          isGroupchat: ctx.isGroupchat,
          originalOccupantId: target.occupantId,
          correctionOccupantId,
        })
      ) {
        return messages
      }
      const fallbacks = parseFallbacks(message)
      const cleanedBody = stripFallbackBody(correction.body, fallbacks, Namespaces.REPLY)
      const next = messages.slice()
      next[idx] = {
        ...target,
        body: cleanedBody,
        edited: true,
      }
      return next
    }
    // If original message is not loaded yet, fall through or ignore gracefully
    return messages
  }

  // 4. Regular message (or MAM retraction tombstone)
  const stanzaAttrId = message.getAttribute("id") ?? undefined
  const { originId } = parseStanzaIds(message)
  const trustedStanzaId = getTrustedStanzaId(message, ctx.archiveJid) ?? ctx.archiveId
  const primaryId = originId ?? trustedStanzaId ?? stanzaAttrId ?? crypto.randomUUID()
  const occupantId = ctx.isGroupchat ? parseOccupantId(message) : undefined

  const bodyEl = Array.from(message.childNodes).find((n): n is Element => isElement(n) && n.tagName === "body")
  const rawBody = bodyEl?.textContent ?? undefined
  const oob = parseOob(message)
  const attachments = parseFileSharing(message)
  const isTombstone = Boolean(retraction?.isTombstone)

  if (!rawBody && !oob && attachments.length === 0 && !isTombstone) {
    return messages
  }

  const reply = parseReply(message)
  const fallbacks = parseFallbacks(message)
  let cleanBody = rawBody ?? ""
  if (reply && cleanBody) {
    cleanBody = stripFallbackBody(cleanBody, fallbacks, Namespaces.REPLY)
  }
  if (isTombstone) {
    cleanBody = ""
  }

  const stamp = ctx.delayStamp ?? parseDelay(message)?.stamp ?? new Date()
  const hints = parseHints(message)
  const isPrivate = hasPrivateCarbonElement(message)
  const unstyled = isUnstyledMessage(message)
  const authorLabel = ctx.isGroupchat ? (getResourceFromJid(from) ?? from) : undefined

  // Deduplicate by originId, trustedStanzaId, or stanzaAttrId
  const candidateIds = [originId, trustedStanzaId, stanzaAttrId].filter((v): v is string => Boolean(v))
  const existingIdx = messages.findIndex((existing) => candidateIds.some((cid) => matchesMessageId(existing, cid)))

  if (existingIdx !== -1) {
    const existing = messages[existingIdx]
    const merged: ChatMessageItem = {
      ...existing,
      stanzaAttrId: existing.stanzaAttrId ?? stanzaAttrId,
      originId: existing.originId ?? originId,
      stanzaId: existing.stanzaId ?? trustedStanzaId,
      occupantId: existing.occupantId ?? occupantId,
      oob: existing.oob ?? oob,
      attachments: existing.attachments ?? (attachments.length > 0 ? attachments : undefined),
      replyTo: existing.replyTo ?? reply,
      unstyled: existing.unstyled || unstyled,
      retracted: existing.retracted || isTombstone,
      retractedAt: existing.retractedAt ?? retraction?.stamp,
      moderatedBy: existing.moderatedBy ?? (retraction?.moderated ? (retraction.moderated.by ?? ctx.archiveJid) : undefined),
      moderationReason: existing.moderationReason ?? retraction?.reason,
      rawXml: existing.rawXml ?? ctx.rawXml,
    }
    const next = messages.slice()
    next[existingIdx] = merged
    return next
  }

  const entry: ChatMessageItem = {
    id: primaryId,
    stanzaAttrId,
    originId,
    stanzaId: trustedStanzaId,
    stamp,
    from,
    to,
    authorLabel,
    ...(occupantId ? { occupantId } : {}),
    isGroupchat: ctx.isGroupchat,
    isFromMe,
    body: cleanBody,
    ...(unstyled ? { unstyled: true } : {}),
    retracted: isTombstone,
    retractedAt: retraction?.stamp,
    ...(retraction?.moderated ? { moderatedBy: retraction.moderated.by ?? ctx.archiveJid } : {}),
    ...(retraction?.reason !== undefined ? { moderationReason: retraction.reason } : {}),
    replyTo: reply,
    oob,
    ...(attachments.length > 0 ? { attachments } : {}),
    reactionsBySender: {},
    deliveryStatus: isFromMe && !ctx.isGroupchat ? "sent" : undefined,
    hints: hints.length > 0 ? hints : undefined,
    isPrivate,
    fromCarbon: ctx.fromCarbon,
    rawXml: ctx.rawXml,
  }

  // Keep chronological ordering when prepending MAM history or inserting delayed messages
  const next = [...messages, entry]
  next.sort((a, b) => a.stamp.getTime() - b.stamp.getTime())
  return next
}

/**
 * Update delivery/read status (XEP-0184 / XEP-0333) on matching outgoing messages.
 * Per XEP-0333, `displayed` / `acknowledged` also applies to earlier outgoing messages.
 */
export function applyDeliveryStatus(messages: ChatMessageItem[], messageId: string, status: DeliveryStatus): ChatMessageItem[] {
  const idx = findMessageById(messages, messageId)
  if (idx === -1) {
    return messages
  }
  const newRank = DELIVERY_RANK[status]
  let changed = false
  const next = messages.map((msg, i) => {
    const shouldUpdate = i === idx || (i < idx && msg.isFromMe && (status === "displayed" || status === "acknowledged"))
    if (!shouldUpdate || !msg.isFromMe) {
      return msg
    }
    const currentRank = msg.deliveryStatus ? DELIVERY_RANK[msg.deliveryStatus] : 0
    if (newRank > currentRank) {
      changed = true
      return { ...msg, deliveryStatus: status }
    }
    return msg
  })
  return changed ? next : messages
}

/**
 * Summarize XEP-0444 reactions on a message into display chips.
 */
export interface ReactionChip {
  emoji: string
  count: number
  senders: string[]
  reactedByMe: boolean
}

export function summarizeReactions(reactionsBySender: Record<string, string[]>, ownSenderKey: string): ReactionChip[] {
  const byEmoji = new Map<string, string[]>()
  for (const [sender, emojis] of Object.entries(reactionsBySender)) {
    for (const emoji of emojis) {
      const list = byEmoji.get(emoji) ?? []
      list.push(sender)
      byEmoji.set(emoji, list)
    }
  }
  return Array.from(byEmoji.entries()).map(([emoji, senders]) => ({
    emoji,
    count: senders.length,
    senders,
    reactedByMe: senders.includes(ownSenderKey),
  }))
}

/**
 * Build a XEP-0461 + XEP-0428 reply body prefix and its Unicode code-point fallback end offset.
 */
export function buildReplyFallback(quotedBody: string, replyText: string): { fullBody: string; fallbackEnd: number } {
  const singleLine = quotedBody.replace(/\s+/g, " ").trim().slice(0, 80)
  const prefix = `> ${singleLine || "..."}\n`
  return {
    fullBody: `${prefix}${replyText}`,
    fallbackEnd: Array.from(prefix).length,
  }
}

/**
 * Serialize a DOM Element (browser native or xmldom) to an XML string.
 */
export function serializeElement(element: Element): string {
  if (typeof globalThis.XMLSerializer !== "undefined") {
    return new globalThis.XMLSerializer().serializeToString(element)
  }
  return element.toString()
}

/**
 * Pretty-print a single XML stanza string for readable inspection in the XML Console.
 */
export function prettyPrintXml(xml: string): string {
  const formatted: string[] = []
  const reg = /(>)(<)(\/*)/g
  const normalized = xml.replace(reg, "$1\n$2$3")
  let indent = 0
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trim()
    if (!line) continue
    if (/^<\/\w/.test(line)) {
      indent = Math.max(0, indent - 1)
    }
    formatted.push(`${"  ".repeat(indent)}${line}`)
    if (/^<\w[^>]*[^/]>$/.test(line) && !/<\/\w+>$/.test(line)) {
      indent++
    }
  }
  return formatted.join("\n")
}
