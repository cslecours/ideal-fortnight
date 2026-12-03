import { createElement as h } from "../../xml/createElement"
import { isElement } from "../../xml/parseXml"
import type { XmlElement } from "../../xml/xmlElement"
import type { DiscoPlugin } from "../disco/discoPlugin"
import { getBareJidFromJid, getNodeFromJid } from "../jid"
import { Namespaces } from "../namespaces"
import type { PubSubFormValues, PubSubItem, PubSubPlugin } from "../pubsub/PubSubPlugin"
import type { MucPlugin, MucRoomState } from "./MucPlugin"

// XEP-0402: PEP Native Bookmarks — https://xmpp.org/extensions/xep-0402.html

export interface Bookmark {
  jid: string
  name?: string
  autojoin: boolean
  nick?: string
  password?: string
}

export interface BookmarksChangeEvent {
  updated: Bookmark[]
  removed: string[]
  bookmarks: Bookmark[]
}

export interface BookmarksPluginOptions {
  /** Optional DiscoPlugin to advertise urn:xmpp:bookmarks:1+notify (falls back to PubSubPlugin's disco). */
  disco?: DiscoPlugin
  /** Optional MucPlugin used by joinAutojoinRooms() and autoJoinOnSync. */
  muc?: MucPlugin
  /** Fallback nickname when a bookmark omits <nick> during auto-join (defaults to localpart of own JID). */
  defaultNick?: string
  /** Automatically join autojoin=true rooms when bookmarks arrive via PEP push (default: false). */
  autoJoinOnPush?: boolean
  /** Invoked whenever bookmarks are added, updated, or removed via PEP notifications. */
  onBookmarksChange?: (event: BookmarksChangeEvent) => void
}

export const BOOKMARKS_PUBLISH_OPTIONS: PubSubFormValues = {
  "pubsub#access_model": "whitelist",
  "pubsub#persist_items": true,
  "pubsub#max_items": "max",
}

export function buildBookmarkConference(bookmark: Bookmark): XmlElement {
  const children: XmlElement[] = []
  if (bookmark.nick) {
    children.push(h("nick", {}, bookmark.nick))
  }
  if (bookmark.password) {
    children.push(h("password", {}, bookmark.password))
  }
  return h(
    "conference",
    {
      xmlns: Namespaces.BOOKMARKS_NATIVE,
      ...(bookmark.name !== undefined ? { name: bookmark.name } : {}),
      autojoin: bookmark.autojoin ? "true" : "false",
    },
    children.length > 0 ? children : undefined
  )
}

export function parseBookmarkItem(item: PubSubItem): Bookmark | undefined {
  const jid = item.id
  const conference = item.payload
  if (!jid || !conference || conference.tagName !== "conference") {
    return undefined
  }
  const xmlns = conference.getAttribute("xmlns")
  if (xmlns && xmlns !== Namespaces.BOOKMARKS_NATIVE) {
    return undefined
  }

  const name = conference.getAttribute("name") ?? undefined
  const autojoinAttr = conference.getAttribute("autojoin")
  const autojoin = autojoinAttr === "true" || autojoinAttr === "1"

  let nick: string | undefined
  let password: string | undefined
  for (const child of Array.from(conference.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "nick" && child.textContent) {
      nick = child.textContent
    } else if (child.tagName === "password" && child.textContent) {
      password = child.textContent
    }
  }

  return {
    jid,
    ...(name !== undefined ? { name } : {}),
    autojoin,
    ...(nick !== undefined ? { nick } : {}),
    ...(password !== undefined ? { password } : {}),
  }
}

export class BookmarksPlugin {
  private bookmarks = new Map<string, Bookmark>()
  private listeners = new Set<(event: BookmarksChangeEvent) => void>()
  private cleanups: Array<() => void> = []
  private readonly muc?: MucPlugin
  private readonly defaultNick?: string
  private readonly autoJoinOnPush: boolean

  constructor(
    private pubsub: PubSubPlugin,
    options: BookmarksPluginOptions = {}
  ) {
    this.muc = options.muc
    this.defaultNick = options.defaultNick
    this.autoJoinOnPush = options.autoJoinOnPush ?? false

    if (options.onBookmarksChange) {
      this.listeners.add(options.onBookmarksChange)
    }

    if (options.disco) {
      void options.disco.addFeature(`${Namespaces.BOOKMARKS_NATIVE}+notify`)
    } else {
      void this.pubsub.registerNotifyFeature(Namespaces.BOOKMARKS_NATIVE)
    }

    this.cleanups.push(
      this.pubsub.onEvent(Namespaces.BOOKMARKS_NATIVE, (event) => {
        // Only accept bookmark PEP notifications from our own bare JID (or omitted from)
        const ownBare = this.pubsub.getOwnBareJid()
        if (event.from && ownBare && getBareJidFromJid(event.from) !== ownBare) {
          return
        }

        const updated: Bookmark[] = []
        const removed: string[] = []

        if (event.type === "items" && event.items) {
          for (const item of event.items) {
            const parsed = parseBookmarkItem(item)
            if (parsed) {
              this.bookmarks.set(parsed.jid, parsed)
              updated.push(parsed)
            }
          }
        } else if (event.type === "retract" && event.retractedIds) {
          for (const roomJid of event.retractedIds) {
            this.bookmarks.delete(roomJid)
            removed.push(roomJid)
          }
        } else if (event.type === "purge" || event.type === "delete") {
          for (const roomJid of this.bookmarks.keys()) {
            removed.push(roomJid)
          }
          this.bookmarks.clear()
        }

        if (updated.length > 0 || removed.length > 0) {
          this.emitChange(updated, removed)
        }

        if (this.autoJoinOnPush && this.muc && updated.length > 0) {
          for (const bookmark of updated) {
            if (bookmark.autojoin) {
              void this.joinBookmarkedRoom(bookmark).catch(() => {})
            }
          }
        }
      })
    )
  }

  private emitChange(updated: Bookmark[], removed: string[]): void {
    const event: BookmarksChangeEvent = {
      updated,
      removed,
      bookmarks: this.getCachedBookmarks(),
    }
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  private resolveNick(bookmark: Bookmark, overrideNick?: string): string | undefined {
    if (bookmark.nick) return bookmark.nick
    if (overrideNick) return overrideNick
    if (this.defaultNick) return this.defaultNick
    const ownBare = this.pubsub.getOwnBareJid()
    return ownBare ? getNodeFromJid(ownBare) : undefined
  }

  private async joinBookmarkedRoom(bookmark: Bookmark, overrideNick?: string): Promise<MucRoomState | undefined> {
    if (!this.muc) {
      return undefined
    }
    if (this.muc.getRoom(bookmark.jid)?.joined) {
      return this.muc.getRoom(bookmark.jid)
    }
    const nick = this.resolveNick(bookmark, overrideNick)
    if (!nick) {
      return undefined
    }
    return await this.muc.joinRoom(bookmark.jid, nick, bookmark.password ? { password: bookmark.password } : {})
  }

  /** Return all currently cached bookmarks. */
  getCachedBookmarks(): Bookmark[] {
    return Array.from(this.bookmarks.values())
  }

  /** Fetch all bookmarks from PEP node `urn:xmpp:bookmarks:1`. */
  async getBookmarks(): Promise<Bookmark[]> {
    const items = await this.pubsub.getItems(Namespaces.BOOKMARKS_NATIVE)
    this.bookmarks.clear()
    for (const item of items) {
      const parsed = parseBookmarkItem(item)
      if (parsed) {
        this.bookmarks.set(parsed.jid, parsed)
      }
    }
    return this.getCachedBookmarks()
  }

  /** Create or update a room bookmark on PEP node `urn:xmpp:bookmarks:1`. */
  async setBookmark(bookmark: Bookmark): Promise<void> {
    const normalized: Bookmark = {
      ...bookmark,
      jid: getBareJidFromJid(bookmark.jid),
    }
    await this.pubsub.publish(Namespaces.BOOKMARKS_NATIVE, normalized.jid, buildBookmarkConference(normalized), BOOKMARKS_PUBLISH_OPTIONS)
    this.bookmarks.set(normalized.jid, normalized)
  }

  /** Remove a room bookmark by retracting its item from `urn:xmpp:bookmarks:1`. */
  async removeBookmark(roomJid: string): Promise<void> {
    const bareRoom = getBareJidFromJid(roomJid)
    await this.pubsub.retractItem(Namespaces.BOOKMARKS_NATIVE, bareRoom, true)
    this.bookmarks.delete(bareRoom)
  }

  /**
   * Join every cached (or provided) bookmark marked `autojoin: true` via the configured `MucPlugin`.
   */
  async joinAutojoinRooms(options?: { defaultNick?: string; bookmarks?: Bookmark[] }): Promise<MucRoomState[]> {
    if (!this.muc) {
      throw new Error("MucPlugin must be configured in BookmarksPluginOptions to auto-join rooms")
    }
    const source = options?.bookmarks ?? this.getCachedBookmarks()
    const joined: MucRoomState[] = []
    for (const bookmark of source) {
      if (!bookmark.autojoin) {
        continue
      }
      const room = await this.joinBookmarkedRoom(bookmark, options?.defaultNick)
      if (room) {
        joined.push(room)
      }
    }
    return joined
  }

  onBookmarksChange(callback: (event: BookmarksChangeEvent) => void): () => void {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.listeners.clear()
    this.bookmarks.clear()
  }
}
