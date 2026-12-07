/// <reference types="vite/client" />

import { html, LitElement, nothing, unsafeCSS } from "lit"
import { customElement, query, state } from "lit/decorators.js"
import {
  AdHocCommandsPlugin,
  type ArchivedMessage,
  type AvatarMetadataEvent,
  AvatarPlugin,
  BlockingPlugin,
  type Bookmark,
  BookmarksPlugin,
  type CarbonMessage,
  CarbonsPlugin,
  ChatMarkersPlugin,
  type ChatState,
  ChatStatesPlugin,
  type ClientState,
  ClientStatePlugin,
  chatStateElement,
  computeFileHash,
  computeVCardPhotoHash,
  createElement,
  type DiscoItem,
  decryptEsfsFile,
  type EncryptedFileSource,
  encryptFileForEsfs,
  type FileSharingAttachment,
  fallbackElement,
  fileSharingElement,
  getBareJidFromJid,
  getNodeFromJid,
  getResourceFromJid,
  HttpUploadPlugin,
  isMarkable,
  type MamQueryResult,
  type MdsDisplayedEntry,
  MessageArchiveManagementPlugin,
  MessageDisplayedSyncPlugin,
  type MucMessage,
  MucPlugin,
  type MucSelfPingResult,
  markableElement,
  Namespaces,
  NicknamePlugin,
  noCopyHint,
  noStoreHint,
  oobElement,
  originIdElement,
  PingPlugin,
  PresencePlugin,
  type PresenceShow,
  PubSubPlugin,
  PushNotificationsPlugin,
  type PushRegistration,
  parseJid,
  parseXml,
  privateCarbonHint,
  RegistrationPlugin,
  type RosterCacheSnapshot,
  type RosterItem,
  RosterPlugin,
  reactionsElement,
  receiptRequestElement,
  render as renderXml,
  replaceElement,
  replyElement,
  retractElement,
  StreamManagementPlugin,
  storeHint,
  type UploadServiceInfo,
  unstyledElement,
  type VCard,
  type VCard4,
  VCard4Plugin,
  VCardPlugin,
  XMPPClient,
  XMPPConnectionState,
  type XmlElement,
} from "../../lib/index"
import {
  applyDeliveryStatus,
  buildReplyFallback,
  conversationKey,
  findMessageById,
  ingestMessageElement,
  prettyPrintXml,
  serializeElement,
  summarizeReactions,
} from "../messageStore"
import type {
  ActiveMainView,
  AuthProfile,
  ChatMessageItem,
  ComposerOptions,
  ConversationTarget,
  InspectorTab,
  PendingDirectInvite,
  PubSubLogEntry,
  RoomSidebarItem,
  RosterContactView,
  SmSummary,
  XmlLogEntry,
} from "../models"
import styles from "./AppComponent.styles.css?inline"
import { applyTheme, getSavedTheme, type ThemeMode } from "./design-system/loadTokens"
import "./AppLayout"
import "./AuthForm"
import "./AvatarBadge"
import "./ChatComposer"
import "./ChatMessage"
import "./InspectorPanel"
import "./MucOccupantsPanel"
import "./Roster/RosterList"

const ROSTER_CACHE_KEY = "xmpp-roster-cache"
const PROFILES_KEY = "xmpp-saved-profiles"
const MAX_XML_LOGS = 200
const MAX_PUBSUB_LOGS = 60

function loadCachedRoster(): RosterCacheSnapshot | undefined {
  try {
    const raw = localStorage.getItem(ROSTER_CACHE_KEY)
    return raw ? (JSON.parse(raw) as RosterCacheSnapshot) : undefined
  } catch {
    return undefined
  }
}

function loadSavedProfiles(): AuthProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    return raw ? (JSON.parse(raw) as AuthProfile[]) : []
  } catch {
    return []
  }
}

function saveProfiles(profiles: AuthProfile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles.slice(0, 6)))
  } catch {
    // ignore storage errors
  }
}

async function prepareAvatarImage(file: File): Promise<{ bytes: Uint8Array; mimeType: string; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error("Could not decode image file"))
      image.src = objectUrl
    })

    const maxDim = 192
    let width = img.naturalWidth || 96
    let height = img.naturalHeight || 96

    if (width <= maxDim && height <= maxDim && file.size <= 64 * 1024 && (file.type === "image/png" || file.type === "image/jpeg")) {
      const buf = await file.arrayBuffer()
      return { bytes: new Uint8Array(buf), mimeType: file.type, width, height }
    }

    const scale = Math.min(1, maxDim / Math.max(width, height))
    width = Math.max(1, Math.round(width * scale))
    height = Math.max(1, Math.round(height * scale))

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable")
    }
    ctx.drawImage(img, 0, 0, width, height)

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Failed to encode avatar image"))), "image/png")
    })
    const buf = await blob.arrayBuffer()
    return { bytes: new Uint8Array(buf), mimeType: "image/png", width, height }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

@customElement("app-component")
export class AppComponent extends LitElement {
  static styles = unsafeCSS(styles)

  client = new XMPPClient()
  connection = this.client.connection
  authData?: AuthProfile

  // Core UI state
  @state() private status: XMPPConnectionState = XMPPConnectionState.None
  @state() private activeView: ActiveMainView = "conversation"
  @state() private inspectorTab: InspectorTab = "tools"
  @state() private selectedTarget?: ConversationTarget
  @state() private showMucAside = true
  @state() private sidebarQuery = ""
  @state() private theme: ThemeMode = getSavedTheme()
  @state() private savedProfiles: AuthProfile[] = loadSavedProfiles()

  // Own status / feedback
  @state() private presence: PresenceShow | "" = ""
  @state() private statusText = ""
  @state() private statusDraft = ""
  @state() private idleSince?: Date
  @state() private ownAvatarHash = ""
  @state() private ownNickname = ""
  @state() private ownVCard4?: VCard4
  @state() private ownVCard?: VCard
  @state() private bannerMessage = ""
  @state() private bannerIsError = false

  // Contacts, presence, subscriptions, blocking, avatars
  @state() private roster: RosterItem[] = []
  @state() private pendingSubscriptions: Array<{ jid: string; status?: string }> = []
  @state() private pendingDirectInvites: PendingDirectInvite[] = []
  @state() private blocklist: string[] = []
  @state() private avatarUrls = new Map<string, string>()
  @state() private peerNicknames = new Map<string, string>()
  @state() private peerChatStates = new Map<string, ChatState>()
  @state() private unreadCounts = new Map<string, number>()

  // MUC & Bookmarks
  @state() private bookmarks: Bookmark[] = []
  @state() private lastSelfPingByRoom = new Map<string, MucSelfPingResult>()
  @state() private mucRevision = 0

  // MDS & Push Notifications
  @state() private mdsEntries: MdsDisplayedEntry[] = []
  @state() private pushSupported?: boolean
  @state() private pushRegistration?: PushRegistration

  // Messages & composer state
  @state() private messagesByConv = new Map<string, ChatMessageItem[]>()
  @state() private mamResultsByConv = new Map<string, MamQueryResult>()
  @state() private loadingHistory = false
  @state() private uploadingFile = false
  @state() private replyingTo?: ChatMessageItem
  @state() private editingMessage?: ChatMessageItem
  @state() private highlightedMessageId = ""
  @state() private inspectedMessage?: ChatMessageItem

  // Protocol telemetry state
  @state() private smSummary: SmSummary = { enabled: false, incoming: 0, outgoing: 0, unacked: 0, resumedCount: 0 }
  @state() private carbonsEnabled = false
  @state() private lastPingRtt?: number
  @state() private keepaliveRunning = false
  @state() private pingHistory: Array<{ target: string; rttMs: number; at: Date }> = []
  @state() private csiSupported = false
  @state() private csiState: ClientState = "active"
  @state() private uploadService?: UploadServiceInfo
  @state() private xmlLogs: XmlLogEntry[] = []
  @state() private xmlPaused = false
  @state() private pubsubLogs: PubSubLogEntry[] = []

  // Modal form drafts
  @state() private addContactJid = ""
  @state() private addContactName = ""
  @state() private addContactGroups = ""
  @state() private addContactSubscribe = true

  @state() private joinRoomJid = ""
  @state() private joinRoomNick = ""
  @state() private joinRoomPassword = ""
  @state() private joinRoomBookmark = true
  @state() private joinRoomAutojoin = true
  @state() private discoveredRooms: DiscoItem[] = []
  @state() private discoveringRooms = false

  @query("#settingsDialog") private settingsDialog?: HTMLDialogElement
  @query("#addContactDialog") private addContactDialog?: HTMLDialogElement
  @query("#joinRoomDialog") private joinRoomDialog?: HTMLDialogElement
  @query("#inspectMessageDialog") private inspectMessageDialog?: HTMLDialogElement
  @query("#avatar-file-input") private avatarFileInput?: HTMLInputElement
  @query("#messages") private messagesContainer?: HTMLDivElement

  private xmlSeq = 1
  private pubsubSeq = 1
  private cleanups: Array<() => void> = []
  private highlightTimer?: ReturnType<typeof setTimeout>
  private bannerTimer?: ReturnType<typeof setTimeout>

  // Plugins (registered with XMPPClient for unified lifecycle teardown)
  discoPlugin = this.client.disco
  streamManagementPlugin = this.client.register(
    "stream-management",
    new StreamManagementPlugin(this.connection, {
      requestAckThreshold: 5,
      onResumed: ({ previd, h, replayedCount }) => {
        this.smSummary = { ...this.smSummary, resumedCount: this.smSummary.resumedCount + 1 }
        this.showToast(`Stream resumed (${previd}) at h=${h}, replayed ${replayedCount}`)
      },
      onStateChange: () => {
        this.syncSmSummary()
      },
    })
  )
  rosterPlugin = this.client.register("roster", new RosterPlugin(this.connection, loadCachedRoster()))
  presencePlugin = this.client.register("presence", new PresencePlugin(this.connection, { disco: this.discoPlugin }))
  carbonsPlugin = this.client.register(
    "carbons",
    new CarbonsPlugin(this.connection, {
      disco: this.discoPlugin,
      onCarbon: (carbon) => this.handleCarbonMessage(carbon),
      onEnabledChange: (enabled) => {
        this.carbonsEnabled = enabled
      },
    })
  )
  mamPlugin = this.client.register("mam", new MessageArchiveManagementPlugin(this.connection))
  pingPlugin = this.client.register(
    "ping",
    new PingPlugin(this.connection, {
      disco: this.discoPlugin,
      intervalMs: 60_000,
      onPing: (rtt) => {
        this.lastPingRtt = rtt
        this.keepaliveRunning = this.pingPlugin.isKeepaliveRunning
        this.recordPing(this.connection.context.domain ?? "server", rtt)
      },
      onTimeout: (missed) => {
        this.showError(`Ping keepalive timed out (${missed} missed)`)
      },
    })
  )
  clientStatePlugin = this.client.register("csi", new ClientStatePlugin(this.connection))
  blockingPlugin = this.client.register(
    "blocking",
    new BlockingPlugin(this.connection, {
      disco: this.discoPlugin,
      onBlocklistChange: (event) => {
        this.blocklist = event.blocklist
        this.showToast(`Blocklist updated (${event.action})`)
      },
    })
  )
  pubsubPlugin = this.client.register("pubsub", new PubSubPlugin(this.connection, { disco: this.discoPlugin }))
  mucPlugin = this.client.register("muc", new MucPlugin(this.connection, { disco: this.discoPlugin }))
  bookmarksPlugin = this.client.register(
    "bookmarks",
    new BookmarksPlugin(this.pubsubPlugin, {
      disco: this.discoPlugin,
      muc: this.mucPlugin,
      onBookmarksChange: (event) => {
        this.bookmarks = event.bookmarks
      },
    })
  )
  avatarPlugin = this.client.register(
    "avatar",
    new AvatarPlugin(this.pubsubPlugin, {
      disco: this.discoPlugin,
      onAvatarMetadata: (event) => {
        void this.handleAvatarMetadata(event)
      },
    })
  )
  nicknamePlugin = this.client.register(
    "nickname",
    new NicknamePlugin(this.pubsubPlugin, {
      disco: this.discoPlugin,
      onNickname: (event) => {
        const bare = getBareJidFromJid(event.jid)
        if (bare === this.ownBareJid) {
          this.ownNickname = event.nick ?? ""
        } else {
          const next = new Map(this.peerNicknames)
          if (event.nick) {
            next.set(bare, event.nick)
          } else {
            next.delete(bare)
          }
          this.peerNicknames = next
        }
      },
    })
  )
  vcard4Plugin = this.client.register(
    "vcard4",
    new VCard4Plugin(this.pubsubPlugin, {
      disco: this.discoPlugin,
      onVCardUpdate: (event) => {
        if (getBareJidFromJid(event.jid) === this.ownBareJid) {
          this.ownVCard4 = event.vcard ?? undefined
        }
      },
    })
  )
  vcardPlugin = this.client.register("vcard", new VCardPlugin(this.connection, { disco: this.discoPlugin }))
  mdsPlugin = this.client.register(
    "mds",
    new MessageDisplayedSyncPlugin(this.pubsubPlugin, {
      disco: this.discoPlugin,
      onDisplayedChange: (event) => {
        this.mdsEntries = event.entries
      },
    })
  )
  adHocCommandsPlugin = this.client.register("ad-hoc-commands", new AdHocCommandsPlugin(this.connection, { disco: this.discoPlugin }))
  registrationPlugin = this.client.register("registration", new RegistrationPlugin(this.connection, { disco: this.discoPlugin }))
  pushPlugin = this.client.register(
    "push",
    new PushNotificationsPlugin(this.connection, {
      disco: this.discoPlugin,
      onEnabledChange: () => {
        this.pushRegistration = this.pushPlugin.activeRegistration
      },
    })
  )
  httpUploadPlugin = this.client.register("http-upload", new HttpUploadPlugin(this.connection, { disco: this.discoPlugin }))
  chatMarkersPlugin = this.client.register(
    "chat-markers",
    new ChatMarkersPlugin(this.connection, {
      disco: this.discoPlugin,
      autoSendReceipts: true,
      onMarker: (event) => {
        const peerBare = getBareJidFromJid(event.from)
        const key = conversationKey("chat", peerBare)
        const list = this.messagesByConv.get(key)
        if (!list) return
        const status = event.type === "received" ? "delivered" : event.type
        const updated = applyDeliveryStatus(list, event.messageId, status)
        if (updated !== list) {
          this.setConversationMessages(key, updated)
        }
      },
      onReceipt: (event) => {
        const peerBare = getBareJidFromJid(event.from)
        const key = conversationKey("chat", peerBare)
        const list = this.messagesByConv.get(key)
        if (!list) return
        const updated = applyDeliveryStatus(list, event.messageId, "delivered")
        if (updated !== list) {
          this.setConversationMessages(key, updated)
        }
      },
    })
  )
  chatStatesPlugin = this.client.register(
    "chat-states",
    new ChatStatesPlugin(this.connection, {
      disco: this.discoPlugin,
      onChatState: (event) => {
        if (event.type === "groupchat") return
        const peerBare = getBareJidFromJid(event.from)
        const next = new Map(this.peerChatStates)
        next.set(peerBare, event.state)
        this.peerChatStates = next
      },
    })
  )

  private get ownBareJid(): string {
    return this.connection.jid ? getBareJidFromJid(this.connection.jid) : getBareJidFromJid(this.authData?.user ?? "")
  }

  private get isConnectedState(): boolean {
    return this.status === XMPPConnectionState.Connected
  }

  connectedCallback(): void {
    super.connectedCallback()

    this.authData = {
      url: localStorage.getItem("xmpp-server-url") ?? "",
      user: localStorage.getItem("xmpp-user") ?? "",
      password: localStorage.getItem("xmpp-password") ?? "",
      resource: localStorage.getItem("xmpp-resource") ?? undefined,
    }

    this.setupListeners()
    this.cleanups.push(this.clientStatePlugin.bindDocumentVisibility())

    const onVisibility = () => {
      this.csiState = this.clientStatePlugin.state
      if (document.visibilityState === "visible") {
        this.markActiveConversationRead()
      }
    }
    document.addEventListener("visibilitychange", onVisibility)
    this.cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility))

    void this.attemptConnection()
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.highlightTimer) clearTimeout(this.highlightTimer)
    if (this.bannerTimer) clearTimeout(this.bannerTimer)
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    void this.client.dispose()
  }

  private setupListeners() {
    // XML Console capture (inbound & outbound)
    this.cleanups.push(
      this.connection.on({ tagName: "" }, (el) => {
        this.pushXmlLog("in", el.tagName, serializeElement(el))
      })
    )
    this.cleanups.push(
      this.connection.onOutgoingMessage({ tagName: "" }, (el) => {
        const xml = renderXml(el)
        this.pushXmlLog("out", el.tagName, xml)

        // Optimistically ingest our own outgoing 1:1 messages (MUC echoes back via server)
        if (el.tagName === "message" && el.attrs?.type !== "groupchat" && el.attrs?.to) {
          const parsed = parseXml(xml)
          const peerBare = getBareJidFromJid(el.attrs.to)
          const key = conversationKey("chat", peerBare)
          const current = this.messagesByConv.get(key) ?? []
          const next = ingestMessageElement(current, parsed, {
            ownJid: this.connection.jid ?? this.ownBareJid,
            archiveJid: this.ownBareJid,
            isGroupchat: false,
            rawXml: xml,
          })
          if (next !== current) {
            this.setConversationMessages(key, next)
            if (this.isViewing("chat", peerBare)) {
              this.scrollMessagesToBottom()
            }
          }
        }
      })
    )

    // Live inbound 1:1 messages via XMPPClient's unified pipeline
    this.cleanups.push(
      this.client.onMessage((msg) => {
        if (msg.source !== "live" || msg.type === "error") {
          return
        }
        const el = msg.raw
        const from = msg.from
        if (!from) return
        const peerBare = getBareJidFromJid(from)
        const key = conversationKey("chat", peerBare)
        const current = this.messagesByConv.get(key) ?? []
        const next = ingestMessageElement(current, el, {
          ownJid: this.client.jid ?? this.ownBareJid,
          archiveJid: this.ownBareJid,
          isGroupchat: false,
          rawXml: serializeElement(el),
        })
        if (next !== current) {
          this.setConversationMessages(key, next)
          if (this.isViewing("chat", peerBare)) {
            this.scrollMessagesToBottom()
            if (document.visibilityState === "visible" && isMarkable(el)) {
              const newest = next[next.length - 1]
              if (newest && !newest.isFromMe) {
                this.chatMarkersPlugin.sendMarker(peerBare, "displayed", newest.stanzaAttrId ?? newest.originId ?? newest.id, "chat")
              }
            }
          } else if (next.length > current.length) {
            this.incrementUnread(key)
          }
        }
      })
    )

    // MUC messages, subject, occupants
    this.cleanups.push(
      this.mucPlugin.onMessage((msg: MucMessage) => {
        const key = conversationKey("muc", msg.roomJid)
        const room = this.mucPlugin.getRoom(msg.roomJid)
        const current = this.messagesByConv.get(key) ?? []
        const next = ingestMessageElement(current, msg.raw, {
          ownJid: this.connection.jid ?? this.ownBareJid,
          archiveJid: msg.roomJid,
          isGroupchat: true,
          ownNick: room?.nick,
          delayStamp: msg.delay?.stamp,
          rawXml: serializeElement(msg.raw),
        })
        if (next !== current) {
          this.setConversationMessages(key, next)
          if (this.isViewing("muc", msg.roomJid)) {
            this.scrollMessagesToBottom()
          } else if (next.length > current.length && !msg.delay) {
            this.incrementUnread(key)
          }
        }
      })
    )
    this.cleanups.push(
      this.mucPlugin.onSubjectChange(() => {
        this.mucRevision++
      })
    )
    this.cleanups.push(
      this.mucPlugin.onOccupantChange(() => {
        this.mucRevision++
      })
    )
    this.cleanups.push(
      this.mucPlugin.onDirectInvite((invite) => {
        if (!this.pendingDirectInvites.some((i) => i.roomJid === invite.roomJid)) {
          this.pendingDirectInvites = [
            ...this.pendingDirectInvites,
            {
              roomJid: invite.roomJid,
              from: invite.from,
              reason: invite.reason,
              password: invite.password,
            },
          ]
          this.showToast(`Direct MUC invite to ${invite.roomJid} from ${invite.from ?? "contact"}`)
        }
      })
    )
    this.cleanups.push(
      this.mucPlugin.onMessageModerated((event) => {
        this.showToast(
          `Message moderated in ${event.roomJid}${event.moderated.by ? ` by ${event.moderated.by}` : ""}${event.reason ? `: ${event.reason}` : ""}`
        )
      })
    )
    this.cleanups.push(
      this.mucPlugin.onSelfPing((result) => {
        const next = new Map(this.lastSelfPingByRoom)
        next.set(result.roomJid, result)
        this.lastSelfPingByRoom = next
        this.mucRevision++
      })
    )

    // Register a sample local Ad-Hoc Command (XEP-0050) for testing responder flows
    this.cleanups.push(
      this.adHocCommandsPlugin.registerCommand("testjig#status", "Ideal Fortnight Client Info", () => ({
        status: "completed",
        notes: [{ type: "info", text: `Connected as ${this.connection.jid ?? "(disconnected)"}` }],
      }))
    )

    // Live PubSub/PEP event log
    this.cleanups.push(
      this.pubsubPlugin.onAnyEvent((event) => {
        const summary =
          event.type === "items"
            ? `${event.items?.length ?? 0} item(s): ${(event.items ?? []).map((i) => i.id ?? "(no id)").join(", ")}`
            : event.type === "retract"
              ? `retracted: ${(event.retractedIds ?? []).join(", ")}`
              : event.type
        const entry: PubSubLogEntry = {
          id: this.pubsubSeq++,
          timestamp: new Date(),
          type: event.type,
          node: event.node,
          from: event.from,
          summary,
        }
        this.pubsubLogs = [entry, ...this.pubsubLogs].slice(0, MAX_PUBSUB_LOGS)
      })
    )

    // Stream errors
    this.cleanups.push(
      this.client.onStreamError((err) => {
        this.showError(`Stream error: ${err.message}`)
      })
    )

    // Presence & subscription requests
    this.cleanups.push(
      this.presencePlugin.onSubscriptionRequest((fromBareJid, status) => {
        if (this.roster.some((e) => e.jid === fromBareJid)) {
          this.rosterPlugin.authorizeSubscription(fromBareJid)
          return
        }
        if (!this.pendingSubscriptions.some((req) => req.jid === fromBareJid)) {
          this.pendingSubscriptions = [...this.pendingSubscriptions, { jid: fromBareJid, status }]
        }
      })
    )
    this.cleanups.push(
      this.presencePlugin.onPresence(() => {
        this.requestUpdate()
      })
    )

    // Roster pushes
    this.cleanups.push(
      this.rosterPlugin.onRosterPush(() => {
        this.roster = this.rosterPlugin.state
        this.reconcilePendingSubscriptions()
        this.saveCachedRoster()
      })
    )

    // Connection lifecycle
    this.cleanups.push(
      this.client.onConnectionStatusChange((status) => {
        this.status = status
        this.csiSupported = this.clientStatePlugin.isSupported()
        this.csiState = this.clientStatePlugin.state
        this.keepaliveRunning = this.pingPlugin.isKeepaliveRunning

        if (status !== XMPPConnectionState.Connected) {
          this.presence = ""
          this.carbonsEnabled = false
          this.pendingSubscriptions = []
          return
        }

        void this.onConnectedBootstrap()
      })
    )
  }

  private async onConnectedBootstrap() {
    this.presence = "chat"
    this.csiSupported = this.clientStatePlugin.isSupported()
    this.csiState = this.clientStatePlugin.state
    this.keepaliveRunning = this.pingPlugin.isKeepaliveRunning

    // Wait for Disco caps hash before broadcasting initial presence (XEP-0115)
    void this.discoPlugin.ready.then(() => {
      this.presencePlugin.setPresence({ show: "chat", status: this.statusText || undefined })
    })

    this.carbonsEnabled = this.carbonsPlugin.enabled

    // Fetch Roster
    try {
      const list = await this.rosterPlugin.getRoster()
      this.roster = list
      this.reconcilePendingSubscriptions()
      this.saveCachedRoster()
      if (!this.selectedTarget && list.length > 0) {
        this.selectConversation({ type: "chat", jid: list[0].jid })
      }
    } catch (err) {
      this.showError(`Failed to load roster: ${err instanceof Error ? err.message : String(err)}`)
    }

    // Fetch Blocklist (XEP-0191)
    void this.blockingPlugin
      .getBlocklist()
      .then((list) => {
        this.blocklist = list
      })
      .catch(() => {
        // Server may not support XEP-0191
      })

    // Fetch PEP Bookmarks (XEP-0402)
    void this.bookmarksPlugin
      .getBookmarks()
      .then((bookmarks) => {
        this.bookmarks = bookmarks
      })
      .catch(() => {
        // No bookmarks yet or PEP unavailable
      })

    // Fetch own avatar metadata (XEP-0084)
    void this.avatarPlugin
      .getAvatarMetadata()
      .then((infos) => {
        if (infos[0] && this.ownBareJid) {
          this.ownAvatarHash = infos[0].id
          void this.handleAvatarMetadata({ jid: this.ownBareJid, infos, primary: infos[0] })
        }
      })
      .catch(() => {})

    // Fetch own PEP Nickname (XEP-0172), vCard4 (XEP-0292), & MDS read state (XEP-0490)
    void this.nicknamePlugin
      .getNickname()
      .then((nick) => {
        if (nick) this.ownNickname = nick
      })
      .catch(() => {})
    void this.vcard4Plugin
      .getVCard()
      .then((vc) => {
        if (vc) this.ownVCard4 = vc
      })
      .catch(() => {})
    void this.mdsPlugin
      .fetchDisplayed()
      .then((entries) => {
        this.mdsEntries = entries
      })
      .catch(() => {})

    // Discover HTTP Upload service (XEP-0363)
    void this.httpUploadPlugin
      .discoverUploadService()
      .then((svc) => {
        this.uploadService = svc
      })
      .catch(() => {})

    // Measure initial server RTT (XEP-0199)
    void this.runPing()
  }

  private pushXmlLog(direction: "in" | "out", tagName: string, xml: string) {
    if (this.xmlPaused) return
    const entry: XmlLogEntry = {
      id: this.xmlSeq++,
      direction,
      tagName,
      timestamp: new Date(),
      xml,
    }
    this.xmlLogs = [entry, ...this.xmlLogs].slice(0, MAX_XML_LOGS)
  }

  private setConversationMessages(key: string, next: ChatMessageItem[]) {
    const updated = new Map(this.messagesByConv)
    updated.set(key, next)
    this.messagesByConv = updated
  }

  private incrementUnread(key: string) {
    const next = new Map(this.unreadCounts)
    next.set(key, (next.get(key) ?? 0) + 1)
    this.unreadCounts = next
  }

  private clearUnread(key: string) {
    if (!this.unreadCounts.has(key)) return
    const next = new Map(this.unreadCounts)
    next.delete(key)
    this.unreadCounts = next
  }

  private isViewing(type: "chat" | "muc", jid: string): boolean {
    return (
      this.activeView === "conversation" &&
      this.selectedTarget?.type === type &&
      getBareJidFromJid(this.selectedTarget.jid) === getBareJidFromJid(jid)
    )
  }

  private scrollMessagesToBottom() {
    void this.updateComplete.then(() => {
      const container = this.messagesContainer
      if (!container) return
      container.scrollTop = container.scrollHeight
    })
  }

  private showToast(msg: string) {
    this.bannerMessage = msg
    this.bannerIsError = false
    if (this.bannerTimer) clearTimeout(this.bannerTimer)
    this.bannerTimer = setTimeout(() => {
      if (!this.bannerIsError) this.bannerMessage = ""
    }, 4500)
  }

  private showError(msg: string) {
    this.bannerMessage = msg
    this.bannerIsError = true
    if (this.bannerTimer) clearTimeout(this.bannerTimer)
  }

  private saveCachedRoster() {
    try {
      localStorage.setItem(ROSTER_CACHE_KEY, JSON.stringify(this.rosterPlugin.getCacheSnapshot()))
    } catch {
      // ignore quota errors
    }
  }

  private syncSmSummary() {
    this.smSummary = {
      ...this.smSummary,
      enabled: this.streamManagementPlugin.context.enabled,
      id: this.streamManagementPlugin.context.id,
      incoming: this.streamManagementPlugin.incomingCount,
      outgoing: this.streamManagementPlugin.outgoingCount,
      unacked: this.streamManagementPlugin.unackedStanzas.length,
    }
  }

  private recordPing(target: string, rttMs: number) {
    this.pingHistory = [{ target, rttMs, at: new Date() }, ...this.pingHistory].slice(0, 12)
  }

  private async handleAvatarMetadata(event: AvatarMetadataEvent) {
    const bare = getBareJidFromJid(event.jid)
    if (!event.primary) {
      const next = new Map(this.avatarUrls)
      next.delete(bare)
      this.avatarUrls = next
      return
    }
    try {
      const data = await this.avatarPlugin.fetchAvatarData(bare, event.primary.id, event.primary.type)
      if (data) {
        const mime = data.type || event.primary.type || "image/png"
        const dataUrl = `data:${mime};base64,${data.base64}`
        const next = new Map(this.avatarUrls)
        next.set(bare, dataUrl)
        this.avatarUrls = next
      }
    } catch {
      // ignore avatar fetch error
    }
  }

  private handleCarbonMessage(carbon: CarbonMessage) {
    const peerJid = carbon.direction === "sent" ? getBareJidFromJid(carbon.to ?? "") : getBareJidFromJid(carbon.from ?? "")
    if (!peerJid) return
    const key = conversationKey("chat", peerJid)
    const current = this.messagesByConv.get(key) ?? []
    const next = ingestMessageElement(current, carbon.message, {
      ownJid: this.connection.jid ?? this.ownBareJid,
      archiveJid: this.ownBareJid,
      isGroupchat: false,
      delayStamp: carbon.delay?.stamp,
      fromCarbon: true,
      rawXml: serializeElement(carbon.message),
    })
    if (next !== current) {
      this.setConversationMessages(key, next)
      if (this.isViewing("chat", peerJid)) {
        this.scrollMessagesToBottom()
      } else if (carbon.direction === "received" && next.length > current.length) {
        this.incrementUnread(key)
      }
    }
  }

  async attemptConnection() {
    if (this.authData?.user) {
      this.bannerMessage = ""
      const { local, bare, domain, resource } = parseJid(this.authData.user)
      const resourcePrefix = this.authData.resource || resource || "testjig"
      const password = this.authData.password
      const anonymous = password.length === 0
      try {
        await this.client.connect({
          url: this.authData.url || undefined,
          reconnect: { initialDelayMs: 1_000, maxDelayMs: 30_000 },
          auth: anonymous
            ? {
                domain,
                resource: `${resourcePrefix}-${crypto.randomUUID().slice(0, 6)}`,
                anonymous: true,
              }
            : {
                authcid: local ?? "",
                authzid: bare,
                domain,
                resource: `${resourcePrefix}-${crypto.randomUUID().slice(0, 6)}`,
                pass: password,
              },
        })
      } catch (err) {
        this.showError(err instanceof Error ? err.message : String(err))
      }
    } else {
      void this.updateComplete.then(() => this.settingsDialog?.showModal())
    }
  }

  private handleAuthSubmit(profile: AuthProfile) {
    this.authData = profile
    localStorage.setItem("xmpp-server-url", profile.url)
    localStorage.setItem("xmpp-user", profile.user)
    localStorage.setItem("xmpp-password", profile.password)
    if (profile.resource) {
      localStorage.setItem("xmpp-resource", profile.resource)
    } else {
      localStorage.removeItem("xmpp-resource")
    }

    const deduped = [profile, ...this.savedProfiles.filter((p) => p.user !== profile.user || p.url !== profile.url)]
    this.savedProfiles = deduped
    saveProfiles(deduped)

    this.settingsDialog?.close()
    void this.attemptConnection()
  }

  private selectConversation(target: ConversationTarget) {
    this.selectedTarget = target
    this.activeView = "conversation"
    this.replyingTo = undefined
    this.editingMessage = undefined

    const key = conversationKey(target.type, target.jid)
    this.clearUnread(key)

    // Lazy-load MAM history on first visit to a conversation
    if (!this.mamResultsByConv.has(key) && this.isConnectedState) {
      void this.loadMamHistory(target, false)
    } else {
      this.scrollMessagesToBottom()
    }

    if (target.type === "chat") {
      // Request avatar metadata if we don't have one cached yet
      const bare = getBareJidFromJid(target.jid)
      if (!this.avatarUrls.has(bare) && this.isConnectedState) {
        void this.avatarPlugin
          .getAvatarMetadata(bare)
          .then((infos) => {
            if (infos[0]) {
              void this.handleAvatarMetadata({ jid: bare, infos, primary: infos[0] })
            }
          })
          .catch(() => {})
      }
      this.markActiveConversationRead()
    }
  }

  private markActiveConversationRead() {
    if (!this.isConnectedState || this.activeView !== "conversation" || this.selectedTarget?.type !== "chat") return
    const peerBare = getBareJidFromJid(this.selectedTarget.jid)
    const key = conversationKey("chat", peerBare)
    const list = this.messagesByConv.get(key) ?? []
    for (let i = list.length - 1; i >= 0; i--) {
      const msg = list[i]
      if (!msg.isFromMe) {
        this.chatMarkersPlugin.sendMarker(peerBare, "displayed", msg.stanzaAttrId ?? msg.originId ?? msg.id, "chat")
        if (msg.stanzaId) {
          void this.mdsPlugin
            .markDisplayed(peerBare, msg.stanzaId)
            .then(() => {
              this.mdsEntries = this.mdsPlugin.getAllCachedDisplayed()
            })
            .catch(() => {})
        }
        break
      }
    }
  }

  private async loadMamHistory(target: ConversationTarget, loadOlder: boolean) {
    const key = conversationKey(target.type, target.jid)
    const existingResult = this.mamResultsByConv.get(key)
    const params = loadOlder
      ? existingResult?.previousPageParams()
      : target.type === "muc"
        ? { jid: target.jid, max: 30 }
        : { with: target.jid, max: 30 }

    if (!params) return

    this.loadingHistory = true
    try {
      const result = await this.mamPlugin.query(params)
      const nextMam = new Map(this.mamResultsByConv)
      nextMam.set(key, result)
      this.mamResultsByConv = nextMam

      const room = target.type === "muc" ? this.mucPlugin.getRoom(target.jid) : undefined
      let list = this.messagesByConv.get(key) ?? []
      for (const archived of result.messages) {
        list = this.ingestArchived(list, archived, target, room?.nick)
      }
      this.setConversationMessages(key, list)
      if (!loadOlder) {
        this.scrollMessagesToBottom()
      }
    } catch {
      // MAM may not be enabled for this room/user
    } finally {
      this.loadingHistory = false
    }
  }

  private ingestArchived(
    list: ChatMessageItem[],
    archived: ArchivedMessage,
    target: ConversationTarget,
    ownNick?: string
  ): ChatMessageItem[] {
    return ingestMessageElement(list, archived.message, {
      ownJid: this.connection.jid ?? this.ownBareJid,
      archiveJid: target.type === "muc" ? target.jid : this.ownBareJid,
      isGroupchat: target.type === "muc",
      ownNick,
      archiveId: archived.archiveId,
      delayStamp: archived.delay?.stamp,
      rawXml: serializeElement(archived.message),
    })
  }

  private handleSendMessage(body: string, options: ComposerOptions) {
    if (!this.selectedTarget || !this.isConnectedState) return
    const { type, jid } = this.selectedTarget
    const isGroupchat = type === "muc"

    // Edit mode (XEP-0308 Last Message Correction)
    if (this.editingMessage) {
      const targetId = this.editingMessage.stanzaAttrId ?? this.editingMessage.originId ?? this.editingMessage.id
      const msgId = crypto.randomUUID()
      const children: XmlElement[] = [originIdElement(msgId), replaceElement(targetId)]
      if (isGroupchat) {
        this.mucPlugin.sendMessage(jid, body, children, msgId)
      } else {
        this.client.sendMessage({ to: jid, type: "chat", id: msgId }, [createElement("body", {}, body), ...children])
      }
      this.editingMessage = undefined
      return
    }

    const msgId = crypto.randomUUID()
    const extraChildren: XmlElement[] = [originIdElement(msgId), chatStateElement("active")]
    if (!isGroupchat) {
      extraChildren.push(markableElement(), receiptRequestElement())
    }
    if (options.noStore) extraChildren.push(noStoreHint())
    if (options.noCopy) extraChildren.push(noCopyHint())
    if (!isGroupchat && options.privateCarbon) extraChildren.push(privateCarbonHint())
    if (options.unstyled) extraChildren.push(unstyledElement())

    let finalBody = body
    if (this.replyingTo) {
      const replyTargetId = this.replyingTo.stanzaId ?? this.replyingTo.originId ?? this.replyingTo.id
      const { fullBody, fallbackEnd } = buildReplyFallback(this.replyingTo.body, body)
      finalBody = fullBody
      extraChildren.push(
        replyElement(replyTargetId, this.replyingTo.from),
        fallbackElement(Namespaces.REPLY, { body: { start: 0, end: fallbackEnd } })
      )
      this.replyingTo = undefined
    }

    if (isGroupchat) {
      this.mucPlugin.sendMessage(jid, finalBody, extraChildren, msgId)
    } else {
      this.client.sendMessage({ to: jid, type: "chat", id: msgId }, [createElement("body", {}, finalBody), ...extraChildren])
    }
  }

  private async handleUploadFile(file: File, encrypt = false) {
    if (!this.selectedTarget || !this.isConnectedState) return
    this.uploadingFile = true
    try {
      const contentType = file.type || "application/octet-stream"
      const rawBytes = new Uint8Array(await file.arrayBuffer())
      const msgId = crypto.randomUUID()
      const extra: XmlElement[] = [originIdElement(msgId), chatStateElement("active")]
      let bodyText: string

      if (encrypt) {
        // XEP-0448 Encrypted Stateless File Sharing (AES-256-GCM)
        const encrypted = await encryptFileForEsfs(rawBytes)
        const url = await this.httpUploadPlugin.uploadFile(encrypted.ciphertext, `${file.name}.enc`, "application/octet-stream")
        this.uploadService = this.httpUploadPlugin.getUploadService()
        extra.push(
          fileSharingElement({
            id: msgId,
            disposition: "attachment",
            file: {
              name: file.name,
              mediaType: contentType,
              size: rawBytes.byteLength,
              hashes: [encrypted.plaintextHash],
            },
            encryptedSources: [
              {
                cipher: encrypted.cipher,
                key: encrypted.key,
                iv: encrypted.iv,
                hashes: [encrypted.ciphertextHash],
                urls: [url],
              },
            ],
          })
        )
        bodyText = url
      } else {
        // XEP-0446 / 0447 Stateless File Sharing + XEP-0066 OOB fallback
        const hash = await computeFileHash(rawBytes, "sha-256")
        const url = await this.httpUploadPlugin.uploadFile(file, file.name, contentType)
        this.uploadService = this.httpUploadPlugin.getUploadService()
        extra.push(
          oobElement(url, file.name),
          fileSharingElement({
            id: msgId,
            disposition: contentType.startsWith("image/") ? "inline" : "attachment",
            file: {
              name: file.name,
              mediaType: contentType,
              size: rawBytes.byteLength,
              hashes: [hash],
            },
            urls: [url],
          })
        )
        bodyText = url
      }

      if (this.selectedTarget.type === "muc") {
        this.mucPlugin.sendMessage(this.selectedTarget.jid, bodyText, extra, msgId)
      } else {
        extra.push(markableElement(), receiptRequestElement())
        this.client.sendMessage({ to: this.selectedTarget.jid, type: "chat", id: msgId }, [createElement("body", {}, bodyText), ...extra])
      }
      this.showToast(`${encrypt ? "Encrypted & uploaded" : "Uploaded"} ${file.name}`)
    } catch (err) {
      this.showError(`File upload failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      this.uploadingFile = false
    }
  }

  private async handleDecryptEsfsAttachment(attachment: FileSharingAttachment, source: EncryptedFileSource) {
    const url = source.urls[0]
    if (!url) {
      this.showError("No download URL present on encrypted attachment")
      return
    }
    try {
      const resp = await fetch(url)
      if (!resp.ok) {
        throw new Error(`Download failed (${resp.status})`)
      }
      const cipherBytes = new Uint8Array(await resp.arrayBuffer())
      const plainBytes = await decryptEsfsFile(cipherBytes, source)
      const blob = new Blob([plainBytes], { type: attachment.file.mediaType || "application/octet-stream" })
      const objUrl = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = objUrl
      link.download = attachment.file.name || "decrypted-file"
      link.click()
      setTimeout(() => URL.revokeObjectURL(objUrl), 5_000)
      this.showToast(`Decrypted ${attachment.file.name || "attachment"} (${plainBytes.byteLength} bytes)`)
    } catch (err) {
      this.showError(`ESFS decrypt failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private async handleModerateMessage(message: ChatMessageItem) {
    if (this.selectedTarget?.type !== "muc" || !message.stanzaId) return
    const reason = window.prompt("Moderation reason (optional, XEP-0425):", "") ?? undefined
    try {
      await this.mucPlugin.moderateMessage(this.selectedTarget.jid, message.stanzaId, reason || undefined)
      this.showToast("Moderation retraction requested (XEP-0425)")
    } catch (err) {
      this.showError(`Moderation failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private handleToggleReaction(message: ChatMessageItem, emoji: string) {
    if (!this.selectedTarget || !this.isConnectedState) return
    const { type, jid } = this.selectedTarget
    const isGroupchat = type === "muc"
    const room = isGroupchat ? this.mucPlugin.getRoom(jid) : undefined
    const ownSenderKey = isGroupchat ? `${jid}/${room?.nick ?? ""}` : this.ownBareJid

    const currentMine = message.reactionsBySender[ownSenderKey] ?? []
    const updatedMine = currentMine.includes(emoji) ? currentMine.filter((e) => e !== emoji) : [...currentMine, emoji]

    const targetId = isGroupchat
      ? (message.stanzaId ?? message.originId ?? message.id)
      : (message.originId ?? message.stanzaAttrId ?? message.id)
    this.client.sendMessage({ to: jid, type: isGroupchat ? "groupchat" : "chat", id: crypto.randomUUID() }, [
      reactionsElement(targetId, updatedMine),
      storeHint(),
    ])
  }

  private handleRetractMessage(message: ChatMessageItem) {
    if (!this.selectedTarget || !this.isConnectedState) return
    const { type, jid } = this.selectedTarget
    const isGroupchat = type === "muc"
    const targetId = message.originId ?? message.stanzaAttrId ?? message.id
    const fallbackBody = "This person attempted to retract a previous message, but your client doesn't support it."

    this.client.sendMessage({ to: jid, type: isGroupchat ? "groupchat" : "chat", id: crypto.randomUUID() }, [
      retractElement(targetId),
      fallbackElement(Namespaces.RETRACT),
      createElement("body", {}, fallbackBody),
      storeHint(),
    ])
  }

  private handleJumpToMessage(targetId: string) {
    if (!this.selectedTarget) return
    const key = conversationKey(this.selectedTarget.type, this.selectedTarget.jid)
    const list = this.messagesByConv.get(key) ?? []
    const idx = findMessageById(list, targetId)
    if (idx === -1) return
    const msg = list[idx]
    this.highlightedMessageId = msg.id
    const el = this.shadowRoot?.querySelector(`chat-message[data-msg-id="${CSS.escape(msg.id)}"]`)
    el?.scrollIntoView({ behavior: "smooth", block: "center" })
    if (this.highlightTimer) clearTimeout(this.highlightTimer)
    this.highlightTimer = setTimeout(() => {
      this.highlightedMessageId = ""
    }, 2000)
  }

  private handleChatState(state: ChatState) {
    if (!this.selectedTarget || !this.isConnectedState) return
    if (this.selectedTarget.type === "chat") {
      this.chatStatesPlugin.sendNotification(this.selectedTarget.jid, state, "chat")
    }
  }

  // Presence & User actions
  private sendPresence(show: PresenceShow, status?: string, idleOverride?: Date | null) {
    try {
      const nextStatus = status !== undefined ? status : this.statusText
      const nextIdle = idleOverride === undefined ? this.idleSince : (idleOverride ?? undefined)
      this.presencePlugin.setPresence({
        show,
        status: nextStatus || undefined,
        ...(nextIdle ? { idleSince: nextIdle } : {}),
        ...(this.ownAvatarHash ? { vcardAvatarHash: this.ownAvatarHash } : {}),
      })
      this.presence = show
      this.statusText = nextStatus
      this.idleSince = nextIdle
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private toggleIdlePresence() {
    if (this.idleSince) {
      this.sendPresence(this.presence || "chat", undefined, null)
      this.showToast("Cleared XEP-0319 idle timestamp")
    } else {
      const now = new Date()
      this.sendPresence("away", undefined, now)
      this.showToast(`Marked idle since ${now.toLocaleTimeString()} (XEP-0319)`)
    }
  }

  private async toggleCarbons() {
    try {
      if (this.carbonsPlugin.enabled) {
        await this.carbonsPlugin.disable()
      } else {
        await this.carbonsPlugin.enable()
      }
      this.carbonsEnabled = this.carbonsPlugin.enabled
      this.showToast(`Message Carbons ${this.carbonsEnabled ? "enabled" : "disabled"}`)
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private async runPing(target?: string) {
    if (!this.isConnectedState) return
    try {
      const rtt = await this.pingPlugin.ping(target)
      this.lastPingRtt = rtt
      const label = target ?? this.connection.context.domain ?? "server"
      this.recordPing(label, rtt)
      if (target !== undefined) {
        this.showToast(`Ping ${label}: ${rtt} ms`)
      }
    } catch (err) {
      this.showError(`Ping failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private toggleKeepalive() {
    if (this.pingPlugin.isKeepaliveRunning) {
      this.pingPlugin.stopKeepalive()
    } else {
      this.pingPlugin.startKeepalive(60_000)
    }
    this.keepaliveRunning = this.pingPlugin.isKeepaliveRunning
  }

  private setCsiState(state: ClientState) {
    const sent = state === "active" ? this.clientStatePlugin.setActive() : this.clientStatePlugin.setInactive()
    this.csiState = this.clientStatePlugin.state
    if (sent) {
      this.showToast(`CSI state set to ${state}`)
    } else {
      this.showError("Server does not advertise XEP-0352 CSI support")
    }
  }

  private async handleAvatarFileSelected(e: Event) {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    input.value = ""
    try {
      const prepared = await prepareAvatarImage(file)
      const info = await this.avatarPlugin.publishAvatar(prepared.bytes, prepared.mimeType, {
        width: prepared.width,
        height: prepared.height,
      })
      const cached = this.avatarPlugin.getCachedAvatar(info.id)
      if (cached && this.ownBareJid) {
        const next = new Map(this.avatarUrls)
        next.set(this.ownBareJid, `data:${prepared.mimeType};base64,${cached.base64}`)
        this.avatarUrls = next
        this.ownAvatarHash = info.id
      }
      this.showToast(`Avatar published (${prepared.width}×${prepared.height}, SHA-1: ${info.id.slice(0, 8)}…)`)
    } catch (err) {
      this.showError(`Avatar upload failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private async clearOwnAvatar() {
    try {
      await this.avatarPlugin.clearAvatar()
      if (this.ownBareJid) {
        const next = new Map(this.avatarUrls)
        next.delete(this.ownBareJid)
        this.avatarUrls = next
        this.ownAvatarHash = ""
      }
      this.showToast("Avatar cleared")
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  // Roster & Subscriptions
  private reconcilePendingSubscriptions() {
    if (this.pendingSubscriptions.length === 0) return
    const rosterJids = new Set(this.roster.map((item) => item.jid))
    const remaining: Array<{ jid: string; status?: string }> = []
    for (const req of this.pendingSubscriptions) {
      if (rosterJids.has(req.jid)) {
        this.rosterPlugin.authorizeSubscription(req.jid)
      } else {
        remaining.push(req)
      }
    }
    if (remaining.length !== this.pendingSubscriptions.length) {
      this.pendingSubscriptions = remaining
    }
  }

  private async acceptSubscription(jid: string) {
    this.pendingSubscriptions = this.pendingSubscriptions.filter((req) => req.jid !== jid)
    try {
      this.rosterPlugin.authorizeSubscription(jid)
      if (!this.roster.some((item) => item.jid === jid)) {
        await this.rosterPlugin.addContact(jid)
      }
      this.rosterPlugin.requestSubscription(jid)
      this.selectConversation({ type: "chat", jid })
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private declineSubscription(jid: string) {
    this.pendingSubscriptions = this.pendingSubscriptions.filter((req) => req.jid !== jid)
    this.rosterPlugin.unauthorizeSubscription(jid)
  }

  private async submitAddContact(e: SubmitEvent) {
    e.preventDefault()
    const jid = this.addContactJid.trim()
    if (!jid) return
    const groups = this.addContactGroups
      .split(",")
      .map((g) => g.trim())
      .filter(Boolean)
    try {
      await this.rosterPlugin.addContact(jid, this.addContactName.trim() || undefined, groups.length > 0 ? groups : undefined)
      if (this.addContactSubscribe) {
        this.rosterPlugin.requestSubscription(jid)
      }
      this.addContactJid = ""
      this.addContactName = ""
      this.addContactGroups = ""
      this.addContactDialog?.close()
      this.showToast(`Added ${jid} to roster`)
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private async removeContact(jid: string) {
    try {
      await this.rosterPlugin.removeContact(jid)
      this.showToast(`Removed ${jid}`)
      if (this.selectedTarget?.type === "chat" && this.selectedTarget.jid === jid) {
        this.selectedTarget = undefined
      }
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  // Blocking (XEP-0191)
  private async blockJid(jid: string) {
    try {
      await this.blockingPlugin.block([jid])
      this.blocklist = this.blockingPlugin.getCachedBlocklist()
      this.showToast(`Blocked ${jid}`)
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private async unblockJid(jid?: string) {
    try {
      await this.blockingPlugin.unblock(jid ? [jid] : undefined)
      this.blocklist = this.blockingPlugin.getCachedBlocklist()
      this.showToast(jid ? `Unblocked ${jid}` : "Unblocked all JIDs")
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private async refreshBlocklist() {
    try {
      this.blocklist = await this.blockingPlugin.getBlocklist()
      this.showToast(`Blocklist refreshed (${this.blocklist.length})`)
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  // MUC & Bookmarks (XEP-0045 + XEP-0402)
  private openJoinRoomDialog() {
    const domain = this.connection.context.domain
    if (!this.joinRoomNick && this.ownBareJid) {
      this.joinRoomNick = getNodeFromJid(this.ownBareJid) ?? "user"
    }
    if (!this.joinRoomJid && domain) {
      this.joinRoomJid = `lobby@conference.${domain}`
    }
    this.joinRoomDialog?.showModal()
  }

  private async discoverPublicRooms() {
    this.discoveringRooms = true
    try {
      this.discoveredRooms = await this.mucPlugin.getRooms()
    } catch (err) {
      this.showError(`Could not list MUC rooms: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      this.discoveringRooms = false
    }
  }

  private async submitJoinRoom(e: SubmitEvent) {
    e.preventDefault()
    const roomJid = getBareJidFromJid(this.joinRoomJid.trim())
    const nick = this.joinRoomNick.trim() || getNodeFromJid(this.ownBareJid) || "user"
    const password = this.joinRoomPassword.trim() || undefined
    if (!roomJid) return

    try {
      await this.mucPlugin.joinRoom(roomJid, nick, password ? { password } : {})
      this.mucRevision++
      if (this.joinRoomBookmark) {
        try {
          await this.bookmarksPlugin.setBookmark({
            jid: roomJid,
            name: roomJid.split("@")[0],
            autojoin: this.joinRoomAutojoin,
            nick,
            ...(password ? { password } : {}),
          })
          this.bookmarks = this.bookmarksPlugin.getCachedBookmarks()
        } catch {
          // Don't fail room join if PEP bookmark publish fails
        }
      }
      this.joinRoomDialog?.close()
      this.joinRoomPassword = ""
      this.selectConversation({ type: "muc", jid: roomJid })
      this.showToast(`Joined ${roomJid} as ${nick}`)
    } catch (err) {
      this.showError(`Failed to join ${roomJid}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private async joinRoomQuick(roomJid: string) {
    const bm = this.bookmarks.find((b) => b.jid === roomJid)
    const nick = bm?.nick || getNodeFromJid(this.ownBareJid) || "user"
    try {
      await this.mucPlugin.joinRoom(roomJid, nick, bm?.password ? { password: bm.password } : {})
      this.mucRevision++
      this.showToast(`Joined ${roomJid}`)
    } catch (err) {
      this.showError(`Failed to join ${roomJid}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private async autoJoinBookmarkedRooms() {
    try {
      const joined = await this.bookmarksPlugin.joinAutojoinRooms()
      this.mucRevision++
      this.showToast(`Auto-joined ${joined.length} bookmarked room(s)`)
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err))
    }
  }

  private cycleTheme() {
    const order: ThemeMode[] = ["system", "light", "dark"]
    const next = order[(order.indexOf(this.theme) + 1) % order.length]
    this.theme = next
    applyTheme(next)
  }

  // Computed sidebar views
  private getRosterViews(): RosterContactView[] {
    const query = this.sidebarQuery.trim().toLowerCase()
    const blockedSet = new Set(this.blocklist)
    return this.roster
      .filter((item) => {
        if (!query) return true
        return item.jid.toLowerCase().includes(query) || (item.name?.toLowerCase().includes(query) ?? false)
      })
      .map((item) => {
        const best = this.presencePlugin.getBestPresence(item.jid)
        const resources = this.presencePlugin.getResources(item.jid)
        const key = conversationKey("chat", item.jid)
        const bare = getBareJidFromJid(item.jid)
        return {
          ...item,
          name: item.name || this.peerNicknames.get(bare),
          presence: best ? (best.show ?? "available") : "",
          status: best?.status ?? (best?.idleSince ? `idle since ${best.idleSince.toLocaleTimeString()}` : ""),
          resourceCount: resources.length,
          avatarUrl: this.avatarUrls.get(bare),
          chatState: this.peerChatStates.get(bare),
          isBlocked: blockedSet.has(item.jid),
          unreadCount: this.unreadCounts.get(key) ?? 0,
        }
      })
      .sort((a, b) => {
        const aOnline = a.presence ? 1 : 0
        const bOnline = b.presence ? 1 : 0
        if (aOnline !== bOnline) return bOnline - aOnline
        return (a.name || a.jid).localeCompare(b.name || b.jid)
      })
  }

  private getRoomViews(): RoomSidebarItem[] {
    void this.mucRevision
    const query = this.sidebarQuery.trim().toLowerCase()
    const map = new Map<string, RoomSidebarItem>()

    for (const bm of this.bookmarks) {
      const joinedState = this.mucPlugin.getRoom(bm.jid)
      const key = conversationKey("muc", bm.jid)
      map.set(bm.jid, {
        jid: bm.jid,
        name: bm.name || bm.jid.split("@")[0],
        joined: Boolean(joinedState?.joined),
        bookmarked: true,
        autojoin: bm.autojoin,
        nick: joinedState?.nick ?? bm.nick,
        password: bm.password,
        subject: joinedState?.subject,
        occupantCount: joinedState?.occupants.size ?? 0,
        unreadCount: this.unreadCounts.get(key) ?? 0,
      })
    }

    for (const room of this.mucPlugin.getJoinedRooms()) {
      if (!map.has(room.jid)) {
        const key = conversationKey("muc", room.jid)
        map.set(room.jid, {
          jid: room.jid,
          name: room.jid.split("@")[0],
          joined: room.joined,
          bookmarked: false,
          autojoin: false,
          nick: room.nick,
          subject: room.subject,
          occupantCount: room.occupants.size,
          unreadCount: this.unreadCounts.get(key) ?? 0,
        })
      }
    }

    return Array.from(map.values())
      .filter((r) => !query || r.jid.toLowerCase().includes(query) || r.name.toLowerCase().includes(query))
      .sort((a, b) => Number(b.joined) - Number(a.joined) || a.name.localeCompare(b.name))
  }

  private presenceDotClass(show?: string): string {
    if (!show || show === "chat" || show === "available") return "online"
    if (show === "away" || show === "xa" || show === "dnd") return show
    return "offline"
  }

  private renderSidebarHeader() {
    const ownAvatar = this.ownBareJid ? (this.avatarUrls.get(this.ownBareJid) ?? "") : ""
    const displayUser = this.ownNickname || this.authData?.user || "Not configured"
    const subline = this.isConnectedState
      ? this.statusText || this.presence || "connected"
      : this.status === XMPPConnectionState.None
        ? "click to configure"
        : this.status

    return html`
      <div class="sidebar-header-slot">
        <button class="user-trigger" popovertarget="user-menu" title=${this.connection.jid ?? displayUser}>
          <avatar-badge
            .label=${displayUser}
            .seed=${this.ownBareJid || displayUser}
            .src=${ownAvatar}
            .presence=${this.isConnectedState ? this.presence || "chat" : ""}
            .showPresence=${true}
            .size=${34}
          ></avatar-badge>
          <div class="user-meta">
            <span class="user-jid">${displayUser}</span>
            <span class="user-status-line">${subline}</span>
          </div>
        </button>

        <button
          class="ghost icon-only"
          title="Connection Settings"
          @click=${() => this.settingsDialog?.showModal()}
        >
          ⚙
        </button>

        <div popover id="user-menu">
          ${
            this.isConnectedState
              ? html`
                  <div class="menu-section-label">Presence</div>
                  <div class="presence-grid">
                    <button class="presence-btn ${this.presence === "chat" ? "active" : ""}" @click=${() => this.sendPresence("chat")}>
                      <span class="dot online"></span> Online
                    </button>
                    <button class="presence-btn ${this.presence === "away" ? "active" : ""}" @click=${() => this.sendPresence("away")}>
                      <span class="dot away"></span> Away
                    </button>
                    <button class="presence-btn ${this.presence === "dnd" ? "active" : ""}" @click=${() => this.sendPresence("dnd")}>
                      <span class="dot dnd"></span> DND
                    </button>
                    <button class="presence-btn ${this.presence === "xa" ? "active" : ""}" @click=${() => this.sendPresence("xa")}>
                      <span class="dot xa"></span> Extended
                    </button>
                  </div>

                  <form
                    class="status-input-row"
                    @submit=${(e: SubmitEvent) => {
                      e.preventDefault()
                      this.sendPresence(this.presence || "chat", this.statusDraft)
                    }}
                  >
                    <input
                      type="text"
                      placeholder="Custom status message…"
                      .value=${this.statusDraft}
                      @input=${(e: Event) => {
                        this.statusDraft = (e.target as HTMLInputElement).value
                      }}
                    />
                    <button type="submit">Set</button>
                  </form>

                  <div class="menu-divider"></div>
                  ${(() => {
                    const ownResources = this.ownBareJid ? this.presencePlugin.getResources(this.ownBareJid) : []
                    if (ownResources.length === 0) return nothing
                    return html`
                      <div class="menu-section-label">Your Active Resources (${ownResources.length})</div>
                      <div class="resource-list" style="max-height: 140px;">
                        ${ownResources.map(
                          (res) => html`
                            <div class="resource-row">
                              <div class="resource-main">
                                <span class="dot ${this.presenceDotClass(res.show)}" style="margin-top: 4px;"></span>
                                <div class="resource-details">
                                  <span class="resource-name" title=${res.from}>
                                    ${res.resource ?? "(no resource)"}${res.from === this.connection.jid ? " (this)" : ""}
                                  </span>
                                  <span class="resource-meta">
                                    ${res.show ?? "available"}${res.status ? ` — ${res.status}` : ""}${
                                      res.priority !== undefined ? ` · prio ${res.priority}` : ""
                                    }
                                  </span>
                                </div>
                              </div>
                            </div>
                          `
                        )}
                      </div>
                      <div class="menu-divider"></div>
                    `
                  })()}
                  <div class="menu-section-label">Profile & Session</div>
                  <button @click=${() => this.toggleIdlePresence()}>
                    ${this.idleSince ? "✓ Clear Idle (XEP-0319)" : "🕒 Mark Idle (XEP-0319)"}
                  </button>
                  <button @click=${() => this.avatarFileInput?.click()}>🖼 Upload Avatar (XEP-0084)</button>
                  <button @click=${() => void this.toggleCarbons()}>
                    ${this.carbonsEnabled ? "✓ Carbons Enabled (Disable)" : "Enable Message Carbons"}
                  </button>
                  <button ?disabled=${!this.smSummary.enabled} @click=${() => this.streamManagementPlugin.requestAck()}>
                    Request SM Ack (&lt;r/&gt;)
                  </button>
                  <div class="menu-divider"></div>
                  <button class="danger" @click=${() => void this.client.disconnect()}>Disconnect</button>
                `
              : html`
                  <button
                    class="primary"
                    ?disabled=${this.status === XMPPConnectionState.Connecting || this.status === XMPPConnectionState.Authenticating}
                    @click=${() => void this.attemptConnection()}
                  >
                    ${
                      this.status === XMPPConnectionState.Connecting || this.status === XMPPConnectionState.Authenticating
                        ? "Connecting…"
                        : "Connect"
                    }
                  </button>
                  <button @click=${() => this.settingsDialog?.showModal()}>Account Settings</button>
                `
          }
        </div>
      </div>
    `
  }

  private renderSidebarBody() {
    const contacts = this.getRosterViews()
    const rooms = this.getRoomViews()
    const selectedChatJid = this.activeView === "conversation" && this.selectedTarget?.type === "chat" ? this.selectedTarget.jid : ""
    const selectedRoomJid = this.activeView === "conversation" && this.selectedTarget?.type === "muc" ? this.selectedTarget.jid : ""

    return html`
      <div class="list-slot">
        <div class="sidebar-search">
          <input
            type="search"
            placeholder="Filter contacts & rooms…"
            .value=${this.sidebarQuery}
            @input=${(e: Event) => {
              this.sidebarQuery = (e.target as HTMLInputElement).value
            }}
          />
        </div>

        <div class="sidebar-scroll">
          ${
            this.pendingSubscriptions.length > 0
              ? html`
                  <div class="subscription-requests">
                    <div class="subscription-requests-title">Subscription Requests (${this.pendingSubscriptions.length})</div>
                    ${this.pendingSubscriptions.map(
                      (req) => html`
                        <div class="subscription-request-item">
                          <div class="subscription-request-jid" title=${req.jid}>${req.jid}</div>
                          ${req.status ? html`<div class="subscription-request-status">${req.status}</div>` : nothing}
                          <div class="subscription-request-actions">
                            <button class="primary" @click=${() => void this.acceptSubscription(req.jid)}>Accept</button>
                            <button @click=${() => this.declineSubscription(req.jid)}>Decline</button>
                          </div>
                        </div>
                      `
                    )}
                  </div>
                `
              : nothing
          }

          ${
            this.pendingDirectInvites.length > 0
              ? html`
                  <div class="subscription-requests">
                    <div class="subscription-requests-title">Direct MUC Invites (${this.pendingDirectInvites.length})</div>
                    ${this.pendingDirectInvites.map(
                      (inv) => html`
                        <div class="subscription-request-item">
                          <div class="subscription-request-jid" title=${inv.roomJid}>${inv.roomJid}</div>
                          <div class="subscription-request-status">
                            ${inv.from ? `from ${inv.from}` : "XEP-0249 invite"}${inv.reason ? ` — ${inv.reason}` : ""}
                          </div>
                          <div class="subscription-request-actions">
                            <button
                              class="primary"
                              @click=${async () => {
                                this.pendingDirectInvites = this.pendingDirectInvites.filter((i) => i.roomJid !== inv.roomJid)
                                const nick = this.ownNickname || getNodeFromJid(this.ownBareJid) || "user"
                                try {
                                  await this.mucPlugin.joinRoom(inv.roomJid, nick, inv.password ? { password: inv.password } : {})
                                  this.mucRevision++
                                  this.selectConversation({ type: "muc", jid: inv.roomJid })
                                  this.showToast(`Joined ${inv.roomJid}`)
                                } catch (err) {
                                  this.showError(err instanceof Error ? err.message : String(err))
                                }
                              }}
                            >
                              Join
                            </button>
                            <button
                              @click=${() => {
                                this.pendingDirectInvites = this.pendingDirectInvites.filter((i) => i.roomJid !== inv.roomJid)
                              }}
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      `
                    )}
                  </div>
                `
              : nothing
          }

          <div class="nav-section">
            <div class="nav-section-header">
              <span>Direct Messages (${contacts.length})</span>
              <div class="nav-section-actions">
                <button
                  class="mini-btn"
                  title="Add contact to roster"
                  ?disabled=${!this.isConnectedState}
                  @click=${() => this.addContactDialog?.showModal()}
                >
                  +
                </button>
              </div>
            </div>
            <roster-list
              .selectedJid=${selectedChatJid}
              .roster=${contacts}
              @select-contact=${(e: CustomEvent<string>) => this.selectConversation({ type: "chat", jid: e.detail })}
            ></roster-list>
          </div>

          ${
            this.pendingDirectInvites.length > 0
              ? html`
                  <div class="subscription-requests">
                    <div class="subscription-requests-title">Direct MUC Invites (${this.pendingDirectInvites.length})</div>
                    ${this.pendingDirectInvites.map(
                      (inv) => html`
                        <div class="subscription-request-item">
                          <div class="subscription-request-jid" title=${inv.roomJid}>${inv.roomJid}</div>
                          <div class="subscription-request-status">
                            ${inv.from ? `from ${inv.from}` : "XEP-0249 invite"}${inv.reason ? ` — ${inv.reason}` : ""}
                          </div>
                          <div class="subscription-request-actions">
                            <button
                              class="primary"
                              @click=${async () => {
                                this.pendingDirectInvites = this.pendingDirectInvites.filter((i) => i.roomJid !== inv.roomJid)
                                const nick = this.ownNickname || getNodeFromJid(this.ownBareJid) || "user"
                                try {
                                  await this.mucPlugin.joinRoom(inv.roomJid, nick, inv.password ? { password: inv.password } : {})
                                  this.mucRevision++
                                  this.selectConversation({ type: "muc", jid: inv.roomJid })
                                  this.showToast(`Joined ${inv.roomJid}`)
                                } catch (err) {
                                  this.showError(err instanceof Error ? err.message : String(err))
                                }
                              }}
                            >
                              Join
                            </button>
                            <button
                              @click=${() => {
                                this.pendingDirectInvites = this.pendingDirectInvites.filter((i) => i.roomJid !== inv.roomJid)
                              }}
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      `
                    )}
                  </div>
                `
              : nothing
          }

          <div class="nav-section">
            <div class="nav-section-header">
              <span>Rooms & Bookmarks (${rooms.length})</span>
              <div class="nav-section-actions">
                ${
                  this.bookmarks.some((b) => b.autojoin)
                    ? html`<button
                        class="mini-btn"
                        title="Auto-join bookmarked rooms (XEP-0402)"
                        ?disabled=${!this.isConnectedState}
                        @click=${() => void this.autoJoinBookmarkedRooms()}
                      >
                        ⚡
                      </button>`
                    : nothing
                }
                <button
                  class="mini-btn"
                  title="Join or browse MUC rooms"
                  ?disabled=${!this.isConnectedState}
                  @click=${() => this.openJoinRoomDialog()}
                >
                  +
                </button>
              </div>
            </div>

            ${
              rooms.length === 0
                ? html`<div style="padding: 0.4rem 0.9rem; font-size: 0.8rem; color: var(--text-muted);">No rooms yet — click + to join</div>`
                : rooms.map(
                    (room) => html`
                      <div
                        class="room-item ${selectedRoomJid === room.jid ? "selected" : ""}"
                        @click=${() => {
                          this.selectConversation({ type: "muc", jid: room.jid })
                          if (!room.joined && this.isConnectedState) {
                            void this.joinRoomQuick(room.jid)
                          }
                        }}
                      >
                        <avatar-badge .label=${room.name} .seed=${room.jid} .isRoom=${true} .size=${32}></avatar-badge>
                        <div class="room-item-info">
                          <div class="room-item-name" title=${room.jid}>
                            <span>${room.name}</span>
                            ${room.bookmarked ? html`<span title="Bookmarked (XEP-0402)">★</span>` : nothing}
                            ${room.joined ? html`<span class="tag-pill joined">${room.occupantCount}</span>` : nothing}
                          </div>
                          <div class="room-item-sub">${room.subject || (room.joined ? `joined as ${room.nick}` : "click to join")}</div>
                        </div>
                        ${room.unreadCount > 0 ? html`<span class="unread-pill">${room.unreadCount}</span>` : nothing}
                      </div>
                    `
                  )
            }
          </div>
        </div>

        <div class="telemetry-footer">
          <button
            class="telemetry-pill ${this.smSummary.enabled ? "ok" : ""}"
            title="Stream Management (XEP-0198) — click to open Tools"
            @click=${() => {
              this.activeView = "inspector"
              this.inspectorTab = "tools"
            }}
          >
            SM:${this.smSummary.enabled ? `${this.smSummary.incoming}/${this.smSummary.outgoing}` : "off"}
          </button>
          <button
            class="telemetry-pill ${this.lastPingRtt !== undefined ? "ok" : ""}"
            title="Click to ping server (XEP-0199)"
            @click=${() => void this.runPing(this.connection.context.domain)}
          >
            RTT:${this.lastPingRtt !== undefined ? `${this.lastPingRtt}ms` : "—"}
          </button>
          <button
            class="telemetry-pill ${this.csiSupported ? (this.csiState === "active" ? "ok" : "warn") : ""}"
            title="Client State Indication (XEP-0352)"
            @click=${() => {
              this.activeView = "inspector"
              this.inspectorTab = "tools"
            }}
          >
            CSI:${this.csiSupported ? this.csiState : "n/a"}
          </button>
          <button
            class="telemetry-pill ${this.carbonsEnabled ? "ok" : ""}"
            title="Message Carbons (XEP-0280)"
            @click=${() => void this.toggleCarbons()}
          >
            Carbons:${this.carbonsEnabled ? "on" : "off"}
          </button>
        </div>
      </div>
    `
  }

  private renderMainHeader() {
    const themeIcon = this.theme === "dark" ? "☾" : this.theme === "light" ? "☀" : "◐"
    const target = this.selectedTarget

    let headerLeft = html`
      <div class="conv-header-left">
        <div class="conv-title-group">
          <div class="conv-title">${this.activeView === "inspector" ? "Protocol Inspector & Tools" : "Ideal Fortnight Testjig"}</div>
          <div class="conv-subtitle">
            ${this.isConnectedState ? `Connected as ${this.connection.jid}` : `Status: ${this.status}`}
          </div>
        </div>
      </div>
    `

    if (this.activeView === "conversation" && target?.type === "chat") {
      const contact = this.roster.find((c) => c.jid === target.jid)
      const best = this.presencePlugin.getBestPresence(target.jid)
      const resources = this.presencePlugin.getResources(target.jid)
      const chatState = this.peerChatStates.get(getBareJidFromJid(target.jid))
      const isBlocked = this.blocklist.includes(target.jid)
      const presenceStr = best
        ? `${best.show ?? "online"}${best.status ? ` — ${best.status}` : ""} (${resources.length} resource${resources.length === 1 ? "" : "s"})`
        : "offline"

      headerLeft = html`
        <div class="conv-header-left">
          <avatar-badge
            .label=${contact?.name || target.jid}
            .seed=${target.jid}
            .src=${this.avatarUrls.get(getBareJidFromJid(target.jid)) ?? ""}
            .presence=${best ? (best.show ?? "available") : ""}
            .showPresence=${true}
            .size=${34}
          ></avatar-badge>
          <div class="conv-title-group">
            <div class="conv-title" title=${target.jid}>
              <span>${contact?.name || target.jid}</span>
              ${isBlocked ? html`<span class="tag-pill" style="background: var(--danger-soft); color: var(--danger);">Blocked</span>` : nothing}
            </div>
            ${
              chatState === "composing" || chatState === "paused"
                ? html`<div class="conv-subtitle typing">${chatState === "composing" ? "typing…" : "paused typing"}</div>`
                : resources.length > 0
                  ? html`
                      <button
                        class="resources-trigger"
                        popovertarget="contact-resources-popover"
                        title="Click to inspect all online resources"
                      >
                        ${presenceStr} ▾
                      </button>
                      <div popover id="contact-resources-popover">
                        <div class="menu-section-label" style="margin-top: 0;">
                          Online Resources for ${target.jid} (${resources.length})
                        </div>
                        <div class="resource-list">
                          ${resources.map((res) => {
                            const caps = this.discoPlugin.getPeerCapsInfo(res.from)
                            return html`
                              <div class="resource-row">
                                <div class="resource-main">
                                  <span class="dot ${this.presenceDotClass(res.show)}" style="margin-top: 4px;"></span>
                                  <div class="resource-details">
                                    <span class="resource-name" title=${res.from}>${res.resource ?? "(bare)"}</span>
                                    <span class="resource-meta">
                                      ${res.show ?? "available"}${res.status ? ` — ${res.status}` : ""}${
                                        res.priority !== undefined ? ` · prio ${res.priority}` : ""
                                      }${res.idleSince ? ` · idle since ${res.idleSince.toLocaleTimeString()}` : ""}
                                    </span>
                                    ${caps ? html`<span class="resource-caps" title=${`${caps.node}#${caps.ver}`}>${caps.node}</span>` : nothing}
                                  </div>
                                </div>
                                <div class="resource-actions">
                                  <button title="Ping this resource (XEP-0199)" @click=${() => void this.runPing(res.from)}>Ping</button>
                                </div>
                              </div>
                            `
                          })}
                        </div>
                      </div>
                    `
                  : html`<div class="conv-subtitle">offline</div>`
            }
          </div>
          <button
            class=${isBlocked ? "" : "danger"}
            title=${isBlocked ? "Unblock contact (XEP-0191)" : "Block contact (XEP-0191)"}
            ?disabled=${!this.isConnectedState}
            @click=${() => void (isBlocked ? this.unblockJid(target.jid) : this.blockJid(target.jid))}
          >
            ${isBlocked ? "Unblock" : "Block"}
          </button>
          ${
            contact
              ? html`<button
                  class="ghost"
                  title="Remove from roster"
                  ?disabled=${!this.isConnectedState}
                  @click=${() => void this.removeContact(target.jid)}
                >
                  Remove
                </button>`
              : nothing
          }
        </div>
      `
    } else if (this.activeView === "conversation" && target?.type === "muc") {
      void this.mucRevision
      const room = this.mucPlugin.getRoom(target.jid)
      const bm = this.bookmarks.find((b) => b.jid === target.jid)
      headerLeft = html`
        <div class="conv-header-left">
          <avatar-badge .label=${bm?.name || target.jid} .seed=${target.jid} .isRoom=${true} .size=${34}></avatar-badge>
          <div class="conv-title-group">
            <div class="conv-title" title=${target.jid}>
              <span>#${bm?.name || target.jid.split("@")[0]}</span>
              ${room?.joined ? html`<span class="tag-pill joined">${room.occupants.size} online</span>` : html`<span class="tag-pill">not joined</span>`}
            </div>
            <div class="conv-subtitle">${room?.subject || target.jid}</div>
          </div>
          <button
            class="ghost"
            title="Toggle room details & occupants"
            @click=${() => {
              this.showMucAside = !this.showMucAside
            }}
          >
            ${this.showMucAside ? "Hide Room Info" : "Room Info"}
          </button>
        </div>
      `
    }

    return html`
      <div class="main-header-slot">
        ${headerLeft}
        <div class="header-actions">
          <div class="segmented">
            <button
              class=${this.activeView === "conversation" ? "active" : ""}
              @click=${() => {
                this.activeView = "conversation"
              }}
            >
              Chat
            </button>
            <button
              class=${this.activeView === "inspector" ? "active" : ""}
              @click=${() => {
                this.activeView = "inspector"
              }}
            >
              Inspector
            </button>
          </div>
          <button class="ghost icon-only" title="Theme: ${this.theme} (click to cycle)" @click=${this.cycleTheme}>
            ${themeIcon}
          </button>
        </div>
      </div>
    `
  }

  private renderConversationScreen() {
    const target = this.selectedTarget
    if (!target) {
      return html`
        <div class="empty-state">
          <h3>Ideal Fortnight — Modern XMPP Testjig</h3>
          <p>
            Select a contact or join a MUC room from the sidebar to start chatting, or switch to the <strong>Inspector</strong> to test
            Ping, CSI, Stream Management, Blocking, PubSub/PEP, Service Discovery, and inspect live XML traffic.
          </p>
          ${
            !this.isConnectedState
              ? html`<button class="primary" @click=${() => this.settingsDialog?.showModal()}>Configure & Connect</button>`
              : html`
                  <div style="display: flex; gap: 0.5rem;">
                    <button class="primary" @click=${() => this.addContactDialog?.showModal()}>Add Contact</button>
                    <button @click=${() => this.openJoinRoomDialog()}>Join MUC Room</button>
                  </div>
                `
          }
          <div class="feature-chips">
            <span class="feature-chip">XEP-0045/0249/0410 MUC</span>
            <span class="feature-chip">XEP-0050 Ad-Hoc Commands</span>
            <span class="feature-chip">XEP-0054/0153/0292 vCard4</span>
            <span class="feature-chip">XEP-0060/0163 PubSub/PEP</span>
            <span class="feature-chip">XEP-0077 Registration</span>
            <span class="feature-chip">XEP-0084 Avatars</span>
            <span class="feature-chip">XEP-0085 Chat States</span>
            <span class="feature-chip">XEP-0172 Nickname</span>
            <span class="feature-chip">XEP-0184/0333 Receipts & Markers</span>
            <span class="feature-chip">XEP-0191 Blocking</span>
            <span class="feature-chip">XEP-0198 SM</span>
            <span class="feature-chip">XEP-0199 Ping</span>
            <span class="feature-chip">XEP-0280 Carbons</span>
            <span class="feature-chip">XEP-0308 Correction</span>
            <span class="feature-chip">XEP-0313 MAM</span>
            <span class="feature-chip">XEP-0319 Idle</span>
            <span class="feature-chip">XEP-0334 Hints</span>
            <span class="feature-chip">XEP-0352 CSI</span>
            <span class="feature-chip">XEP-0357 Push</span>
            <span class="feature-chip">XEP-0359 Stanza IDs</span>
            <span class="feature-chip">XEP-0363/0446/0447/0448 SFS/ESFS</span>
            <span class="feature-chip">XEP-0393 Styling</span>
            <span class="feature-chip">XEP-0402 Bookmarks</span>
            <span class="feature-chip">XEP-0421 Occupant IDs</span>
            <span class="feature-chip">XEP-0424/0425 Retract & Moderate</span>
            <span class="feature-chip">XEP-0444 Reactions</span>
            <span class="feature-chip">XEP-0461 Replies</span>
            <span class="feature-chip">XEP-0490 MDS</span>
          </div>
        </div>
      `
    }

    const key = conversationKey(target.type, target.jid)
    const messages = this.messagesByConv.get(key) ?? []
    const mamResult = this.mamResultsByConv.get(key)
    const isGroupchat = target.type === "muc"
    const room = isGroupchat ? this.mucPlugin.getRoom(target.jid) : undefined
    const ownSenderKey = isGroupchat ? `${target.jid}/${room?.nick ?? ""}` : this.ownBareJid
    const ownOccupant = room ? room.occupants.get(room.nick) : undefined
    const canModerate = Boolean(
      ownOccupant && (ownOccupant.role === "moderator" || ownOccupant.affiliation === "owner" || ownOccupant.affiliation === "admin")
    )
    const peerState = !isGroupchat ? this.peerChatStates.get(getBareJidFromJid(target.jid)) : undefined

    return html`
      <div id="messages">
        ${
          mamResult?.hasNextPage
            ? html`
                <div class="load-more-row">
                  <button ?disabled=${this.loadingHistory} @click=${() => void this.loadMamHistory(target, true)}>
                    ${this.loadingHistory ? "Loading history…" : "Load older messages (MAM)"}
                  </button>
                </div>
              `
            : nothing
        }

        ${
          messages.length === 0
            ? html`<div class="empty-state">
                <p>${this.loadingHistory ? "Loading archive history…" : "No messages yet. Say hello!"}</p>
              </div>`
            : messages.map((msg, idx) => {
                const prev = idx > 0 ? messages[idx - 1] : undefined
                const sameDay = prev && prev.stamp.toDateString() === msg.stamp.toDateString()
                const dateDivider = sameDay
                  ? ""
                  : new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(msg.stamp)

                const prevFromKey = prev ? (isGroupchat ? prev.from : getBareJidFromJid(prev.from)) : ""
                const curFromKey = isGroupchat ? msg.from : getBareJidFromJid(msg.from)
                const within5Min = prev ? msg.stamp.getTime() - prev.stamp.getTime() < 5 * 60_000 : false
                const showAuthor = !prev || prevFromKey !== curFromKey || !within5Min || Boolean(dateDivider)

                const authorName = isGroupchat
                  ? (msg.authorLabel ?? getResourceFromJid(msg.from) ?? msg.from)
                  : (this.roster.find((c) => c.jid === getBareJidFromJid(msg.from))?.name ?? getBareJidFromJid(msg.from))

                const avatarUrl = isGroupchat ? "" : (this.avatarUrls.get(getBareJidFromJid(msg.from)) ?? "")

                let replyTarget: { author: string; snippet: string } | undefined
                if (msg.replyTo) {
                  const foundIdx = findMessageById(messages, msg.replyTo.id)
                  if (foundIdx !== -1) {
                    const orig = messages[foundIdx]
                    replyTarget = {
                      author: isGroupchat
                        ? (orig.authorLabel ?? getResourceFromJid(orig.from) ?? orig.from)
                        : orig.isFromMe
                          ? "You"
                          : (this.roster.find((c) => c.jid === getBareJidFromJid(orig.from))?.name ?? getBareJidFromJid(orig.from)),
                      snippet: orig.retracted ? "Retracted message" : orig.body || orig.oob?.url || "(attachment)",
                    }
                  }
                }

                return html`
                  <chat-message
                    data-msg-id=${msg.id}
                    .message=${msg}
                    .authorName=${authorName}
                    .avatarUrl=${avatarUrl}
                    .showAuthor=${showAuthor}
                    .dateDivider=${dateDivider}
                    .replyTarget=${replyTarget}
                    .reactions=${summarizeReactions(msg.reactionsBySender, ownSenderKey)}
                    .canModerate=${canModerate}
                    ?highlighted=${this.highlightedMessageId === msg.id}
                    @reply-message=${(e: CustomEvent<ChatMessageItem>) => {
                      this.editingMessage = undefined
                      this.replyingTo = e.detail
                    }}
                    @edit-message=${(e: CustomEvent<ChatMessageItem>) => {
                      this.replyingTo = undefined
                      this.editingMessage = e.detail
                    }}
                    @retract-message=${(e: CustomEvent<ChatMessageItem>) => this.handleRetractMessage(e.detail)}
                    @moderate-message=${(e: CustomEvent<ChatMessageItem>) => void this.handleModerateMessage(e.detail)}
                    @decrypt-esfs-attachment=${(e: CustomEvent<{ attachment: FileSharingAttachment; source: EncryptedFileSource }>) =>
                      void this.handleDecryptEsfsAttachment(e.detail.attachment, e.detail.source)}
                    @toggle-reaction=${(e: CustomEvent<{ message: ChatMessageItem; emoji: string }>) =>
                      this.handleToggleReaction(e.detail.message, e.detail.emoji)}
                    @jump-to-message=${(e: CustomEvent<string>) => this.handleJumpToMessage(e.detail)}
                    @inspect-message=${(e: CustomEvent<ChatMessageItem>) => {
                      this.inspectedMessage = e.detail
                      this.inspectMessageDialog?.showModal()
                    }}
                  ></chat-message>
                `
              })
        }
      </div>

      ${peerState === "composing" ? html`<div class="typing-bar">${target.jid} is typing…</div>` : nothing}

      <chat-composer
        .disabled=${!this.isConnectedState || (isGroupchat && !room?.joined)}
        .isGroupchat=${isGroupchat}
        .uploading=${this.uploadingFile}
        .replyingTo=${this.replyingTo}
        .editingMessage=${this.editingMessage}
        .placeholder=${
          isGroupchat
            ? room?.joined
              ? `Message #${target.jid.split("@")[0]}…`
              : "Join the room to send messages"
            : `Message ${target.jid}…`
        }
        @send-message=${(e: CustomEvent<{ body: string; options: ComposerOptions }>) =>
          this.handleSendMessage(e.detail.body, e.detail.options)}
        @upload-file=${(e: CustomEvent<{ file: File; encrypt: boolean }>) => void this.handleUploadFile(e.detail.file, e.detail.encrypt)}
        @chat-state=${(e: CustomEvent<ChatState>) => this.handleChatState(e.detail)}
        @cancel-reply=${() => {
          this.replyingTo = undefined
        }}
        @cancel-edit=${() => {
          this.editingMessage = undefined
        }}
      ></chat-composer>
    `
  }

  private renderInspector() {
    return html`
      <inspector-panel
        .activeTab=${this.inspectorTab}
        .connected=${this.isConnectedState}
        .connection=${this.connection}
        .disco=${this.discoPlugin}
        .pubsub=${this.pubsubPlugin}
        .adHocCommands=${this.adHocCommandsPlugin}
        .registration=${this.registrationPlugin}
        .smSummary=${this.smSummary}
        .carbonsEnabled=${this.carbonsEnabled}
        .lastPingRtt=${this.lastPingRtt}
        .keepaliveRunning=${this.keepaliveRunning}
        .pingHistory=${this.pingHistory}
        .csiSupported=${this.csiSupported}
        .csiState=${this.csiState}
        .idleSince=${this.idleSince}
        .blocklist=${this.blocklist}
        .ownAvatarUrl=${this.ownBareJid ? (this.avatarUrls.get(this.ownBareJid) ?? "") : ""}
        .ownAvatarHash=${this.ownAvatarHash}
        .ownJid=${this.ownBareJid}
        .ownNickname=${this.ownNickname}
        .ownVCard4=${this.ownVCard4}
        .ownVCard=${this.ownVCard}
        .mdsEntries=${this.mdsEntries}
        .pushSupported=${this.pushSupported}
        .pushRegistration=${this.pushRegistration}
        .uploadService=${this.uploadService}
        .xmlLogs=${this.xmlLogs}
        .xmlPaused=${this.xmlPaused}
        .pubsubLogs=${this.pubsubLogs}
        @tab-change=${(e: CustomEvent<InspectorTab>) => {
          this.inspectorTab = e.detail
        }}
        @ping-target=${(e: CustomEvent<string | undefined>) => void this.runPing(e.detail)}
        @toggle-keepalive=${() => this.toggleKeepalive()}
        @csi-set=${(e: CustomEvent<ClientState>) => this.setCsiState(e.detail)}
        @toggle-idle=${() => this.toggleIdlePresence()}
        @set-nickname=${async (e: CustomEvent<string>) => {
          try {
            await this.nicknamePlugin.setNickname(e.detail)
            this.ownNickname = e.detail
            this.showToast(`Published PEP nickname "${e.detail}" (XEP-0172)`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @fetch-nickname=${async () => {
          try {
            const nick = await this.nicknamePlugin.getNickname()
            this.ownNickname = nick ?? ""
            this.showToast(nick ? `PEP nickname: ${nick}` : "No PEP nickname set")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @clear-nickname=${async () => {
          try {
            await this.nicknamePlugin.clearNickname()
            this.ownNickname = ""
            this.showToast("Cleared PEP nickname")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @fetch-vcard4=${async () => {
          try {
            const vc = await this.vcard4Plugin.getVCard()
            this.ownVCard4 = vc
            this.showToast(vc ? "Fetched PEP vCard4 (XEP-0292)" : "No vCard4 published yet")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @save-vcard4=${async (e: CustomEvent<VCard4>) => {
          try {
            await this.vcard4Plugin.setVCard(e.detail)
            this.ownVCard4 = e.detail
            this.showToast("Published PEP vCard4 (XEP-0292)")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @clear-vcard4=${async () => {
          try {
            await this.vcard4Plugin.clearVCard()
            this.ownVCard4 = undefined
            this.showToast("Cleared PEP vCard4")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @fetch-vcard=${async () => {
          try {
            const vc = await this.vcardPlugin.retrieveInfo()
            this.ownVCard = vc ?? undefined
            if (vc?.photo) {
              const hash = await computeVCardPhotoHash(vc.photo)
              if (hash) this.ownAvatarHash = hash
            }
            this.showToast(vc ? "Fetched vCard-temp (XEP-0054)" : "No vCard-temp found")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @save-vcard=${async (e: CustomEvent<VCard>) => {
          try {
            await this.vcardPlugin.setInfo(e.detail)
            this.ownVCard = e.detail
            this.showToast("Saved vCard-temp (XEP-0054)")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @broadcast-vcard-avatar=${() => {
          this.presencePlugin.setPresence({
            show: this.presence || "chat",
            status: this.statusText || undefined,
            vcardAvatarHash: this.ownAvatarHash || null,
          })
          this.showToast(
            this.ownAvatarHash ? `Broadcast XEP-0153 photo hash (${this.ownAvatarHash.slice(0, 8)}…)` : "Broadcast XEP-0153 empty <photo/>"
          )
        }}
        @fetch-mds=${async () => {
          try {
            this.mdsEntries = await this.mdsPlugin.fetchDisplayed()
            this.showToast(`Synced ${this.mdsEntries.length} MDS read marker(s) (XEP-0490)`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @clear-mds=${async (e: CustomEvent<string>) => {
          try {
            await this.mdsPlugin.clearDisplayed(e.detail)
            this.mdsEntries = this.mdsPlugin.getAllCachedDisplayed()
            this.showToast(`Cleared MDS marker for ${e.detail}`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @check-push-support=${async () => {
          try {
            this.pushSupported = await this.pushPlugin.isSupported()
            this.showToast(`Server ${this.pushSupported ? "supports" : "does not advertise"} XEP-0357 Push Notifications`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @enable-push=${async (e: CustomEvent<{ jid: string; node: string; secret?: string }>) => {
          try {
            await this.pushPlugin.enable(e.detail.jid, e.detail.node, e.detail.secret ? { secret: e.detail.secret } : undefined)
            this.pushRegistration = this.pushPlugin.activeRegistration
            this.showToast(`Enabled XEP-0357 Push on ${e.detail.jid}`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @disable-push=${async () => {
          try {
            await this.pushPlugin.disable()
            this.pushRegistration = this.pushPlugin.activeRegistration
            this.showToast("Disabled XEP-0357 Push Notifications")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @sm-request-ack=${() => this.streamManagementPlugin.requestAck()}
        @sm-simulate-drop=${() => {
          this.connection.abort()
          this.showToast("Simulated transport drop — waiting for reconnect & SM resume")
        }}
        @toggle-carbons=${() => void this.toggleCarbons()}
        @discover-upload=${async () => {
          try {
            const svc = await this.httpUploadPlugin.discoverUploadService()
            this.uploadService = svc
            this.showToast(svc ? `Discovered upload service: ${svc.jid}` : "No HTTP Upload service found")
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @pick-avatar=${() => this.avatarFileInput?.click()}
        @clear-avatar=${() => void this.clearOwnAvatar()}
        @block-jid=${(e: CustomEvent<string>) => void this.blockJid(e.detail)}
        @unblock-jid=${(e: CustomEvent<string>) => void this.unblockJid(e.detail)}
        @unblock-all=${() => void this.unblockJid()}
        @refresh-blocklist=${() => void this.refreshBlocklist()}
        @toggle-xml-pause=${() => {
          this.xmlPaused = !this.xmlPaused
        }}
        @clear-xml-logs=${() => {
          this.xmlLogs = []
        }}
      ></inspector-panel>
    `
  }

  private renderMucAside() {
    if (this.activeView !== "conversation" || this.selectedTarget?.type !== "muc" || !this.showMucAside) {
      return nothing
    }
    void this.mucRevision
    const roomJid = this.selectedTarget.jid
    const room = this.mucPlugin.getRoom(roomJid)
    const bookmark = this.bookmarks.find((b) => b.jid === roomJid)

    return html`
      <muc-occupants-panel
        slot="aside"
        .roomJid=${roomJid}
        .room=${room}
        .bookmark=${bookmark}
        .lastSelfPing=${this.lastSelfPingByRoom.get(roomJid)}
        @set-subject=${(e: CustomEvent<{ roomJid: string; subject: string }>) => {
          this.mucPlugin.setSubject(e.detail.roomJid, e.detail.subject)
        }}
        @save-bookmark=${async (e: CustomEvent<Bookmark>) => {
          try {
            await this.bookmarksPlugin.setBookmark(e.detail)
            this.bookmarks = this.bookmarksPlugin.getCachedBookmarks()
            this.showToast(`Bookmark saved for ${e.detail.jid}`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @remove-bookmark=${async (e: CustomEvent<string>) => {
          try {
            await this.bookmarksPlugin.removeBookmark(e.detail)
            this.bookmarks = this.bookmarksPlugin.getCachedBookmarks()
            this.showToast(`Bookmark removed for ${e.detail}`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @change-nick=${async (e: CustomEvent<{ roomJid: string; nick: string }>) => {
          try {
            await this.mucPlugin.changeNick(e.detail.roomJid, e.detail.nick)
            this.mucRevision++
            this.showToast(`Changed nickname to ${e.detail.nick}`)
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @muc-self-ping=${async (e: CustomEvent<{ roomJid: string; autoRejoin: boolean }>) => {
          try {
            const res = await this.mucPlugin.selfPing(e.detail.roomJid, { autoRejoin: e.detail.autoRejoin })
            this.showToast(
              `Self-ping ${e.detail.roomJid}: ${res.status}${res.rttMs !== undefined ? ` (${res.rttMs} ms)` : ""}${res.rejoined ? " — rejoined" : ""}`
            )
          } catch (err) {
            this.showError(err instanceof Error ? err.message : String(err))
          }
        }}
        @invite-user=${(e: CustomEvent<{ roomJid: string; userJid: string; direct?: boolean }>) => {
          if (e.detail.direct) {
            this.mucPlugin.sendDirectInvite(e.detail.roomJid, e.detail.userJid)
            this.showToast(`Sent direct XEP-0249 invite to ${e.detail.userJid}`)
          } else {
            this.mucPlugin.inviteUser(e.detail.roomJid, e.detail.userJid)
            this.showToast(`Invited ${e.detail.userJid} to ${e.detail.roomJid}`)
          }
        }}
        @leave-room=${(e: CustomEvent<string>) => {
          this.mucPlugin.leaveRoom(e.detail)
          this.mucRevision++
          this.showToast(`Left ${e.detail}`)
        }}
        @join-room-quick=${(e: CustomEvent<string>) => void this.joinRoomQuick(e.detail)}
      ></muc-occupants-panel>
    `
  }

  private renderDialogs() {
    return html`
      <input
        id="avatar-file-input"
        type="file"
        accept="image/*"
        style="display: none;"
        @change=${(e: Event) => void this.handleAvatarFileSelected(e)}
      />

      <!-- Auth / Connection Settings Dialog -->
      <dialog id="settingsDialog">
        <auth-form
          .data=${this.authData}
          .savedProfiles=${this.savedProfiles}
          @auth-submit=${(e: CustomEvent<AuthProfile>) => this.handleAuthSubmit(e.detail)}
          @auth-cancel=${() => this.settingsDialog?.close()}
        ></auth-form>
      </dialog>

      <!-- Add Contact Dialog -->
      <dialog id="addContactDialog">
        <form class="dialog-form" @submit=${(e: SubmitEvent) => void this.submitAddContact(e)}>
          <h3>Add Contact to Roster</h3>
          <div class="dialog-field">
            <label for="add-jid">JID</label>
            <input
              id="add-jid"
              type="text"
              required
              placeholder="bob@ideal-fortnight.example"
              .value=${this.addContactJid}
              @input=${(e: Event) => {
                this.addContactJid = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="dialog-field">
            <label for="add-name">Display Name (optional)</label>
            <input
              id="add-name"
              type="text"
              placeholder="Bob"
              .value=${this.addContactName}
              @input=${(e: Event) => {
                this.addContactName = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="dialog-field">
            <label for="add-groups">Groups (comma-separated, optional)</label>
            <input
              id="add-groups"
              type="text"
              placeholder="Friends, Work"
              .value=${this.addContactGroups}
              @input=${(e: Event) => {
                this.addContactGroups = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <label style="display: flex; align-items: center; gap: 0.4rem; font-size: 0.82rem;">
            <input
              type="checkbox"
              .checked=${this.addContactSubscribe}
              @change=${(e: Event) => {
                this.addContactSubscribe = (e.target as HTMLInputElement).checked
              }}
            />
            Send presence subscription request
          </label>
          <div class="dialog-actions">
            <button type="button" @click=${() => this.addContactDialog?.close()}>Cancel</button>
            <button type="submit" class="primary">Add Contact</button>
          </div>
        </form>
      </dialog>

      <!-- Join / Browse MUC Room Dialog -->
      <dialog id="joinRoomDialog">
        <form class="dialog-form" @submit=${(e: SubmitEvent) => void this.submitJoinRoom(e)}>
          <h3>Join or Create MUC Room (XEP-0045)</h3>
          <div class="dialog-field">
            <label for="muc-room-jid">Room JID</label>
            <input
              id="muc-room-jid"
              type="text"
              required
              placeholder="lobby@conference.ideal-fortnight.example"
              .value=${this.joinRoomJid}
              @input=${(e: Event) => {
                this.joinRoomJid = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="dialog-field">
            <label for="muc-nick">Nickname</label>
            <input
              id="muc-nick"
              type="text"
              required
              placeholder="alice"
              .value=${this.joinRoomNick}
              @input=${(e: Event) => {
                this.joinRoomNick = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="dialog-field">
            <label for="muc-pass">Password (optional)</label>
            <input
              id="muc-pass"
              type="password"
              placeholder="Room password if protected"
              .value=${this.joinRoomPassword}
              @input=${(e: Event) => {
                this.joinRoomPassword = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div style="display: flex; gap: 1rem; font-size: 0.82rem;">
            <label style="display: inline-flex; align-items: center; gap: 0.35rem;">
              <input
                type="checkbox"
                .checked=${this.joinRoomBookmark}
                @change=${(e: Event) => {
                  this.joinRoomBookmark = (e.target as HTMLInputElement).checked
                }}
              />
              Save PEP Bookmark
            </label>
            <label style="display: inline-flex; align-items: center; gap: 0.35rem;">
              <input
                type="checkbox"
                .checked=${this.joinRoomAutojoin}
                ?disabled=${!this.joinRoomBookmark}
                @change=${(e: Event) => {
                  this.joinRoomAutojoin = (e.target as HTMLInputElement).checked
                }}
              />
              Auto-join
            </label>
          </div>

          <div style="display: flex; flex-direction: column; gap: 0.4rem;">
            <button type="button" ?disabled=${this.discoveringRooms} @click=${() => void this.discoverPublicRooms()}>
              ${this.discoveringRooms ? "Discovering rooms…" : "Browse Public Rooms on Server"}
            </button>
            ${
              this.discoveredRooms.length > 0
                ? html`
                    <div class="discovered-rooms">
                      ${this.discoveredRooms.map(
                        (item) => html`
                          <button
                            type="button"
                            class="discovered-room-btn"
                            @click=${() => {
                              this.joinRoomJid = item.jid
                            }}
                          >
                            <span>${item.name || item.jid}</span>
                            <span style="opacity: 0.65; font-family: var(--font-mono);">${item.jid}</span>
                          </button>
                        `
                      )}
                    </div>
                  `
                : nothing
            }
          </div>

          <div class="dialog-actions">
            <button type="button" @click=${() => this.joinRoomDialog?.close()}>Cancel</button>
            <button type="submit" class="primary">Join Room</button>
          </div>
        </form>
      </dialog>

      <!-- Inspect Single Message XML Dialog -->
      <dialog id="inspectMessageDialog">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 1rem;">
          <h3 style="margin: 0; font-size: 0.95rem;">Stanza XML Inspector</h3>
          <button @click=${() => this.inspectMessageDialog?.close()}>Close</button>
        </div>
        <pre class="inspect-xml-pre">${this.inspectedMessage?.rawXml ? prettyPrintXml(this.inspectedMessage.rawXml) : ""}</pre>
      </dialog>
    `
  }

  render() {
    const showAside = this.activeView === "conversation" && this.selectedTarget?.type === "muc" && this.showMucAside

    return html`
      <app-layout ?showAside=${showAside}>
        <div slot="header" style="width: 100%;">${this.renderSidebarHeader()}</div>
        <div slot="subroute-header" style="width: 100%;">${this.renderMainHeader()}</div>
        <div slot="list" style="height: 100%;">${this.renderSidebarBody()}</div>
        <div slot="subroute" class="subroute-slot">
          ${
            this.bannerMessage
              ? html`
                  <div class="toast-banner ${this.bannerIsError ? "error" : ""}">
                    <span>${this.bannerIsError ? "⚠ " : ""}${this.bannerMessage}</span>
                    <button
                      class="ghost"
                      style="padding: 2px 6px;"
                      @click=${() => {
                        this.bannerMessage = ""
                      }}
                    >
                      ✕
                    </button>
                  </div>
                `
              : nothing
          }
          ${this.activeView === "inspector" ? this.renderInspector() : this.renderConversationScreen()}
        </div>
        ${this.renderMucAside()}
      </app-layout>

      ${this.renderDialogs()}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "app-component": AppComponent
  }
}
