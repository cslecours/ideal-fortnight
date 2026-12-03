/// <reference types="vite/client" />

import { css, html, LitElement, nothing, type PropertyValues, unsafeCSS } from "lit"
import { customElement, state } from "lit/decorators.js"
import {
  type ArchivedMessage,
  type CarbonMessage,
  CarbonsPlugin,
  createElement,
  DiscoPlugin,
  getBareJidFromJid,
  MessageArchiveManagementPlugin,
  PresencePlugin,
  type PresenceShow,
  parseDelay,
  parseForwarded,
  parseJid,
  parseXml,
  type QueryResult,
  render,
  Roster,
  type RosterCacheSnapshot,
  type RosterItem,
  StreamManagementPlugin,
  XMPPConnection,
} from "../../lib/index"
import styles from "./AppComponent.styles.css?inline"
import "./AppLayout"
import "./AuthForm"
import "./Roster/RosterList"
import "./ChatMessage"
import "./DiscoServerSection"

const ROSTER_CACHE_KEY = "xmpp-roster-cache"

function loadCachedRoster(): RosterCacheSnapshot | undefined {
  try {
    const raw = localStorage.getItem(ROSTER_CACHE_KEY)
    if (!raw) return undefined
    return JSON.parse(raw) as RosterCacheSnapshot
  } catch {
    return undefined
  }
}

interface ChatEntry {
  id: string
  stamp: Date | undefined
  from: string | undefined
  to: string | undefined
  body: string | undefined
}

@customElement("app-component")
export class AppComponent extends LitElement {
  static styles = unsafeCSS(styles)

  connection = new XMPPConnection()
  authData?: { url: string; user: string; password: string }

  @state() status = ""
  @state() jid = ""
  @state() roster: RosterItem[] = []
  @state() messages: ChatEntry[] = []
  @state() presence = ""
  @state() activeView: "chat" | "disco" = "chat"
  @state() lastError = ""
  @state() carbonsEnabled = false
  @state() pendingSubscriptions: Array<{ jid: string; status?: string }> = []
  @state() smSummary = { enabled: false, id: undefined as string | undefined, incoming: 0, outgoing: 0, unacked: 0, resumedCount: 0 }

  streamManagementPlugin = new StreamManagementPlugin(this.connection, {
    requestAckThreshold: 5,
    onResumed: ({ previd, h, replayedCount }) => {
      console.log(`Stream resumed (${previd}) at h=${h}, replayed ${replayedCount} stanza(s)`)
      this.smSummary = { ...this.smSummary, resumedCount: this.smSummary.resumedCount + 1 }
    },
    onStateChange: () => {
      this.syncSmSummary()
    },
  })
  rosterPlugin = new Roster(this.connection, loadCachedRoster())
  presencePlugin = new PresencePlugin(this.connection)
  discoPlugin = new DiscoPlugin(this.connection)
  carbonsPlugin = new CarbonsPlugin(this.connection, {
    disco: this.discoPlugin,
    onCarbon: (carbon) => this.handleCarbonMessage(carbon),
  })
  mamPlugin = new MessageArchiveManagementPlugin(this.connection)

  result?: QueryResult
  listObserver?: MutationObserver

  connectedCallback(): void {
    super.connectedCallback()

    this.authData = {
      url: localStorage.getItem("xmpp-server-url") ?? "",
      user: localStorage.getItem("xmpp-user") ?? "",
      password: localStorage.getItem("xmpp-password") ?? "",
    }

    // Outgoing message (avoid mutating the stanza queued by StreamManagement)
    this.connection.onOutgoingMessage({ tagName: "message" }, (el) => {
      if (this.jid === el.attrs?.to) {
        const parsedElement = parseXml(render(el))
        const body = parsedElement.getElementsByTagName("body").item(0)?.textContent ?? undefined
        if (body) {
          this.messages = [
            ...this.messages,
            {
              id: parsedElement.getAttribute("id") ?? "",
              stamp: new Date(),
              from: parsedElement.getAttribute("from") ?? this.connection.jid,
              to: parsedElement.getAttribute("to") ?? this.jid,
              body,
            },
          ]
        }
      }
    })

    this.connection.on({ tagName: "message" }, (el) => {
      // Forwarded messages are handled by CarbonsPlugin and MessageArchiveManagementPlugin
      if (parseForwarded(el)) {
        return
      }

      const body = el.getElementsByTagName("body").item(0)?.textContent ?? undefined
      if (!body) {
        return
      }

      const from = el.getAttribute("from") ?? undefined
      if (from) {
        const fromBareJid = getBareJidFromJid(from)
        if (!this.jid) {
          this.jid = fromBareJid
        }
        if (this.jid === fromBareJid) {
          this.messages = [
            ...this.messages,
            {
              id: el.getAttribute("id") ?? "",
              stamp: parseDelay(el)?.stamp ?? new Date(),
              from,
              to: el.getAttribute("to") ?? undefined,
              body,
            },
          ]
        }
      }
    })

    this.connection.onStreamError((err) => {
      this.lastError = err.message
    })

    this.presencePlugin.onSubscriptionRequest((fromBareJid, status) => {
      if (this.roster.find((e) => e.jid === fromBareJid)) {
        this.rosterPlugin.authorizeSubscription(fromBareJid)
        return
      }
      if (!this.pendingSubscriptions.some((req) => req.jid === fromBareJid)) {
        this.pendingSubscriptions = [...this.pendingSubscriptions, { jid: fromBareJid, status }]
      }
    })

    this.presencePlugin.onPresence(() => {
      this.requestUpdate()
    })

    this.rosterPlugin.onRosterPush(() => {
      this.roster = this.rosterPlugin.state
      this.reconcilePendingSubscriptions()
      this.saveCachedRoster()
    })

    this.connection.onConnectionStatusChange((status) => {
      this.status = status.toString()
      if (status !== "connected") {
        this.presence = ""
        this.pendingSubscriptions = []
      }
      if (status === "connected") {
        this.rosterPlugin.getRoster().then((list) => {
          this.roster = list
          this.reconcilePendingSubscriptions()
          this.saveCachedRoster()
          const firstJid = this.roster.find(Boolean)?.jid
          if (firstJid) {
            this.updateJid(firstJid)
          }
        })
        this.presence = "chat"
        this.discoPlugin.ready.then(() => {
          this.presencePlugin.setPresence()
        })
      }
    })

    this.attemptConnection()
  }

  @state() isScrolledToBottom = true

  protected firstUpdated(_changedProperties: PropertyValues): void {
    super.firstUpdated(_changedProperties)
    if (this.shadowRoot?.querySelector("#messages")) {
      this.listObserver = new MutationObserver((mutations) => {
        const element = this.shadowRoot?.querySelector("#messages")!

        if (this.isScrolledToBottom) {
          console.log("SCROLLING TO BOTTOM", element.lastElementChild)
          element.lastElementChild?.scrollIntoView({ behavior: this.messages.length > 20 ? "smooth" : "instant" })
        }
      })
      this.listObserver.observe(this.shadowRoot.querySelector("#messages")!, { childList: true })
    }
  }

  async attemptConnection() {
    if (this.authData?.user && this.authData?.password && this.authData?.url) {
      this.lastError = ""
      const { local, bare, domain, resource } = parseJid(this.authData.user)
      try {
        await this.connection.connect({
          url: this.authData.url,
          reconnect: { initialDelayMs: 1_000, maxDelayMs: 30_000 },
          auth: {
            authcid: local ?? "",
            authzid: bare,
            domain,
            resource: (resource ?? "") + crypto.randomUUID().slice(30),
            pass: this.authData.password.trim(),
          },
        })
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err)
      }
    } else {
      this.shadowRoot?.querySelector<HTMLDialogElement>("#settingsDialog")?.showModal()
    }
  }

  disconnectedCallback(): void {
    this.carbonsPlugin.dispose()
    this.presencePlugin.dispose()
    this.streamManagementPlugin.dispose()
    this.discoPlugin.dispose()
    this.connection.unsubscribe()
    this.listObserver?.disconnect()
  }

  private saveCachedRoster() {
    try {
      localStorage.setItem(ROSTER_CACHE_KEY, JSON.stringify(this.rosterPlugin.getCacheSnapshot()))
    } catch {
      // ignore storage quota errors
    }
  }

  private handleCarbonMessage(carbon: CarbonMessage) {
    if (!carbon.body) {
      return
    }
    const peerJid = carbon.direction === "sent" ? getBareJidFromJid(carbon.to ?? "") : getBareJidFromJid(carbon.from ?? "")
    if (peerJid !== this.jid) {
      return
    }
    this.messages = [
      ...this.messages,
      {
        id: carbon.id ?? "",
        stamp: carbon.delay?.stamp ?? new Date(),
        from: carbon.from,
        to: carbon.to,
        body: carbon.body,
      },
    ]
  }

  private async toggleCarbons() {
    try {
      if (this.carbonsPlugin.enabled) {
        await this.carbonsPlugin.disable()
      } else {
        await this.carbonsPlugin.enable()
      }
      this.carbonsEnabled = this.carbonsPlugin.enabled
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err)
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

  render() {
    return html`
            <app-layout>
              <div slot="header" class="header-slot">
                ${this.renderHeader()}
              </div>
            <div slot="subroute-header" class="header-slot">
              ${this.renderChatHeader()}
            </div>
            </div>
            <div slot="list" class="list-slot">
              ${this.renderRoster()}
            </div>
            <div slot="subroute" class="subroute-slot">
              ${
                this.activeView === "disco"
                  ? html`<disco-server-section .connection=${this.connection} .disco=${this.discoPlugin}></disco-server-section>`
                  : this.renderChatScreen()
              }
            </div>
            </div>
            </app-layout>
        `
  }

  private renderHeader() {
    return html`<div>
    <button popovertarget="user-menu">
      ${this.presence === "" ? "⚪️" : ""}
      ${this.presence === "chat" ? "🟢" : ""}
      ${this.presence === "dnd" ? "⛔️" : ""}
      ${this.presence === "away" ? "🟡" : ""}
      ${this.presence === "xa" ? "🟠" : ""}
      ${this.authData?.user} 
      ${this.status === "disconnected" ? "⚪️" : ""}
    </button>
    <div popover id="user-menu">
      ${
        this.status === "connected"
          ? html`
      <button @click=${() => this.sendPresence("chat")}>🟢 Online </button>
      <button @click=${() => this.sendPresence("away")}>🟡 Away</button> 
      <button @click=${() => this.sendPresence("dnd")}>⛔️ Do not disturb</button>
      <button @click=${() => this.sendPresence("xa")}>🟠 Extended away</button>
      <button @click="${() => this.sendPresence((prompt('Presence = "chat" | "away" | "dnd" | "xa"', "chat") as Parameters<typeof this.sendPresence>[0]) ?? "chat", prompt("Status") ?? "")}">Set Status</button>
      <hr/>
      <button ?disabled=${!this.smSummary.enabled} @click=${() => this.streamManagementPlugin.requestAck()}>🔄 Request SM Ack (&lt;r/&gt;)</button>
      <button @click=${() => void this.toggleCarbons()}>${this.carbonsPlugin.enabled ? "📋 Disable Carbons" : "📋 Enable Carbons"}</button>
      <hr/>
      `
          : nothing
      }
      ${this.status === "connected" ? html`<button @click="${() => this.connection.disconnect()}">🛑 Disconnect</button>` : nothing}
      ${this.status === "connecting" || this.status === "authenticating" ? html`<button disabled>🟢 Connecting</button>` : nothing}
      ${this.status === "disconnecting" ? html`<button disabled>🛑 Disconnecting</button>` : nothing}
      ${this.status === "disconnected" || this.status === "failed" || this.status === "none" ? html`<button @click="${this.attemptConnection}">🟢 Connect</button>` : nothing}
    </div>
    <span
      title=${this.smSummary.id ? `SM session: ${this.smSummary.id}` : "Stream Management inactive"}
      style="font-size: 0.8em; margin-left: 8px; opacity: 0.85;"
    >
      SM: ${this.smSummary.enabled ? "on" : "off"} (in:${this.smSummary.incoming} out:${this.smSummary.outgoing} unacked:${this.smSummary.unacked}${this.smSummary.resumedCount > 0 ? ` resumed:${this.smSummary.resumedCount}` : ""})
    </span>
    ${
      this.lastError
        ? html`<span style="color: #ff6b6b; font-size: 0.8em; margin-left: 8px;" title=${this.lastError}>⚠ ${this.lastError}</span>`
        : nothing
    }
    ${
      this.status === "disconnected" || this.status === "failed" || this.status === "none"
        ? html`
    <button @click="${() => (this.shadowRoot?.getElementById("settingsDialog") as HTMLDialogElement).showModal()}">Settings</button>
    <dialog id="settingsDialog">
      <auth-form method="dialog" @submit="${(e: CustomEvent<{ url?: string; user?: string; password?: string }>) => {
        this.authData = {
          url: e.detail.url ?? "",
          user: e.detail.user ?? "",
          password: e.detail.password ?? "",
        }
        localStorage.setItem("xmpp-server-url", this.authData.url)
        localStorage.setItem("xmpp-user", this.authData.user)
        localStorage.setItem("xmpp-password", this.authData.password)
        this.shadowRoot?.querySelector<HTMLDialogElement>("#settingsDialog")?.close()
      }}" .data="${this.authData}"></auth-form>
    </dialog>
    `
        : nothing
    }
  </div>`
  }

  private renderChatHeader() {
    const contact = this.roster.find((c) => c.jid === this.jid)
    const bestPresence = this.jid ? this.presencePlugin.getBestPresence(this.jid) : undefined
    const resources = this.jid ? this.presencePlugin.getResources(this.jid) : []
    const presenceLabel = bestPresence ? `${bestPresence.show ?? "online"}${bestPresence.status ? ` — ${bestPresence.status}` : ""} (${resources.length})` : "offline"

    return html`
    <div style="flex: 1; align-self: center; display: flex; justify-content: space-between; align-items: center;">
      <span title="${this.jid}">${contact?.name || this.jid} ${this.jid ? `· ${presenceLabel}` : ""}</span>
      <div>
        <button ?disabled=${this.activeView === "chat"} @click=${() => (this.activeView = "chat")}>Chat</button>
        <button ?disabled=${this.activeView === "disco"} @click=${() => (this.activeView = "disco")}>Disco</button>
      </div>
    </div>
    `
  }

  private renderChatScreen() {
    return html`
      <div id="messages">
        ${
          this.result?.hasNextPage &&
          html`<div><button @click=${() => {
            const previousPageParams = this.result?.previousPageParams() ?? false
            if (typeof previousPageParams === "object") {
              this.mamPlugin.query(previousPageParams).then((result) => {
                const older = result.messages.filter((m) => !!m.body).map((m) => this.mapArchivedMessage(m))
                this.messages = [...older, ...this.messages]
                this.result = result
              })
            }
          }}>Load more</button></div>`
        }
        ${this.messages.map((message, index) => {
          const previous = index === 0 ? undefined : this.messages.at(index - 1)
          return this.renderMessage(message, previous?.stamp, previous?.from)
        })}
      </div>
      <form class="form" @submit="${(e: SubmitEvent) => {
        e.preventDefault()
        this.connection.sendMessage(
          { to: this.jid, type: "chat" },
          createElement("body", {}, this.shadowRoot?.querySelector<HTMLInputElement>("#text")?.value) ?? "ERROR_INPUT"
        )
        ;(e.target as HTMLFormElement | null)?.reset()
      }}"
        >
        <div class="form-line">
        <input required type="text" style="flex: 1; height:30px; padding-left:4px;" id="text" name="text" placeholder="Send a message"/>
        <button type="submit"
        >Send</button>
        </div>
        <div class="form-line"><label><input type="checkbox" ?checked=${this.isScrolledToBottom} @change=${() => (this.isScrolledToBottom = !this.isScrolledToBottom)}>Scroll on new messages</label></div>
      </form>
    `
  }
  renderMessage(
    message: {
      id: string
      stamp: Date | undefined
      from: string | undefined
      to: string | undefined
      body: string | undefined
    },
    lastMessageTimeStamp: Date | undefined,
    lastMessageAuthor: string | undefined
  ): any {
    const messageFrom = message.from ?? ""
    const lastMessageInSameMinute = (message.stamp?.getTime() || 0) - 1000 * 60 < (lastMessageTimeStamp?.getTime() || 0)
    console.log(
      "Last Message Author",
      getBareJidFromJid(lastMessageAuthor ?? ""),
      "Current Message Author",
      getBareJidFromJid(messageFrom)
    )
    // const lastMessageSameAuthor = getBareJidFromJid(message.from ?? "") === getBareJidFromJid(lastMessageAuthor ?? "")
    const date = message.stamp
      ? new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "long",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }).format(message.stamp)
      : ""
    const name = this.roster.find((c) => c.jid === getBareJidFromJid(messageFrom))?.name ?? message.from
    const isFromMe = getBareJidFromJid(messageFrom) === getBareJidFromJid(this.connection.jid ?? "")
    const shouldRenderAuthor =
      !lastMessageAuthor || getBareJidFromJid(lastMessageAuthor) !== getBareJidFromJid(messageFrom) || !lastMessageInSameMinute
    console.log(shouldRenderAuthor, message, lastMessageAuthor, lastMessageTimeStamp)
    return html`
    <chat-message .isFromMe=${isFromMe} .date=${message.stamp}>
    <span slot="date">${
      lastMessageInSameMinute
        ? nothing
        : html`
          ${date}
          `
    }</span>
    ${shouldRenderAuthor ? html`<span slot="author" title="${message.from ?? ""}">${name}</span>` : nothing}
    ${message.body}
    </chat-message>`
  }
  private reconcilePendingSubscriptions() {
    if (this.pendingSubscriptions.length === 0) {
      return
    }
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
      if (!this.jid || this.jid === jid) {
        this.updateJid(jid)
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err)
    }
  }

  private declineSubscription(jid: string) {
    this.pendingSubscriptions = this.pendingSubscriptions.filter((req) => req.jid !== jid)
    this.rosterPlugin.unauthorizeSubscription(jid)
  }

  private renderRoster() {
    if (this.isConnected) {
      const rosterWithPresence = this.roster.map((item) => {
        const best = this.presencePlugin.getBestPresence(item.jid)
        return {
          ...item,
          presence: best ? (best.show ?? "available") : "",
          status: best?.status ?? "",
        }
      })
      return html`
      ${
        this.pendingSubscriptions.length > 0
          ? html`<div class="subscription-requests">
              <div class="subscription-requests-title">Subscription Requests</div>
              ${this.pendingSubscriptions.map(
                (req) => html`
                  <div class="subscription-request-item">
                    <div class="subscription-request-jid" title=${req.jid}>${req.jid}</div>
                    ${req.status ? html`<div class="subscription-request-status">${req.status}</div>` : nothing}
                    <div class="subscription-request-actions">
                      <button variant="primary" @click=${() => void this.acceptSubscription(req.jid)}>Accept</button>
                      <button @click=${() => this.declineSubscription(req.jid)}>Decline</button>
                    </div>
                  </div>
                `
              )}
            </div>`
          : nothing
      }
      <roster-list .jid=${this.jid} @selected=${(event: CustomEvent<string>) => this.updateJid(event.detail)} .roster=${rosterWithPresence}></roster-list>
      <div style="display: flex; flex-direction: column; padding: var(--padding-base);">
      <button @click=${async () => {
        const jid = prompt("JID to Add To Roster")
        if (!jid) return
        const name = prompt("Name") ?? undefined
        const groupsRaw = prompt("Groups (comma-separated, optional)") ?? ""
        const groups = groupsRaw
          .split(",")
          .map((g) => g.trim())
          .filter(Boolean)
        await this.rosterPlugin.addContact(jid, name || undefined, groups.length > 0 ? groups : undefined)
        this.rosterPlugin.requestSubscription(jid)
      }}>Add to Roster</button>
      </div>`
    }
    return nothing
  }

  sendPresence(presence: PresenceShow, status?: string) {
    try {
      this.presencePlugin.setPresence({ show: presence, status: status || undefined })
      this.presence = presence
    } catch (e) {
      console.log("ERROR")
      this.presence = ""
      console.error(e)
    }
  }

  private mapArchivedMessage(m: ArchivedMessage): ChatEntry {
    return {
      id: m.id ?? m.archiveId,
      stamp: m.delay?.stamp,
      from: m.from,
      to: m.to,
      body: m.body,
    }
  }

  updateJid(jid: string) {
    this.result = undefined
    this.jid = jid
    this.messages = []
    this.mamPlugin.query({ with: jid, max: 20 }).then((result) => {
      this.messages = result.messages.filter((m) => !!m.body).map((m) => this.mapArchivedMessage(m))
      this.result = result
    })
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "app-component": AppComponent
  }
}
