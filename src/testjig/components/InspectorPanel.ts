import { css, html, LitElement, nothing } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import {
  type AdHocCommandResponse,
  type AdHocCommandsPlugin,
  buildSubmitForm,
  type ClientState,
  createElement,
  type DiscoItem,
  type DiscoPlugin,
  type MdsDisplayedEntry,
  type PubSubPlugin,
  type PushRegistration,
  parseXml,
  type RegistrationPlugin,
  type RegistrationRequirements,
  render as renderXml,
  type UploadServiceInfo,
  type VCard,
  type VCard4,
  type XMPPConnection,
} from "../../lib/index"
import { prettyPrintXml, serializeElement } from "../messageStore"
import type { InspectorTab, PubSubLogEntry, SmSummary, XmlLogEntry } from "../models"
import "./AvatarBadge"
import "./DiscoServerSection"

function formatBytes(bytes?: number): string {
  if (bytes === undefined) return "unknown"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

@customElement("inspector-panel")
export class InspectorPanel extends LitElement {
  static styles = css`
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      background: var(--surface-0);
      color: var(--text-primary);
    }

    .tabs {
      display: flex;
      gap: 0.25rem;
      padding: 0.6rem 1rem 0;
      background: var(--surface-1);
      border-bottom: 1px solid var(--border-subtle);
      flex-shrink: 0;
    }

    .tab {
      border: none;
      background: transparent;
      color: var(--text-secondary);
      font-family: inherit;
      font-size: 0.84rem;
      font-weight: 600;
      padding: 0.55rem 0.9rem;
      border-bottom: 2px solid transparent;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
    }

    .tab:hover {
      color: var(--text-primary);
    }

    .tab.active {
      color: var(--accent);
      border-bottom-color: var(--accent);
    }

    .tab-badge {
      font-size: 0.7rem;
      padding: 1px 6px;
      border-radius: var(--radius-pill);
      background: var(--surface-2);
      color: var(--text-secondary);
    }

    .content {
      flex: 1;
      overflow-y: auto;
      padding: 1rem 1.25rem;
      min-height: 0;
    }

    .tools-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
      gap: 0.9rem;
    }

    .card {
      background: var(--surface-1);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      padding: 0.9rem 1rem;
      box-shadow: var(--shadow-sm);
      display: flex;
      flex-direction: column;
      gap: 0.65rem;
    }

    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }

    .card-title {
      font-weight: 600;
      font-size: 0.9rem;
    }

    .xep-tag {
      font-family: var(--font-mono);
      font-size: 0.7rem;
      padding: 2px 6px;
      border-radius: var(--radius-pill);
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
    }

    .kv-grid {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.25rem 0.75rem;
      font-size: 0.82rem;
    }

    .kv-key {
      color: var(--text-muted);
    }

    .kv-val {
      font-family: var(--font-mono);
      font-size: 0.8rem;
      word-break: break-all;
    }

    .row {
      display: flex;
      gap: 0.45rem;
      flex-wrap: wrap;
      align-items: center;
    }

    input,
    textarea,
    select {
      padding: 0.42rem 0.65rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-0);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.82rem;
      outline: none;
    }

    input.mono,
    textarea.mono {
      font-family: var(--font-mono);
      font-size: 0.78rem;
    }

    input:focus,
    textarea:focus {
      border-color: var(--accent);
    }

    button {
      padding: 0.42rem 0.75rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.8rem;
      font-weight: 500;
      cursor: pointer;
    }

    button:hover:not(:disabled) {
      background: var(--surface-3);
    }

    button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
    }

    button.primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    button.danger {
      background: var(--danger-soft);
      border-color: transparent;
      color: var(--danger);
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      padding: 2px 8px;
      border-radius: var(--radius-pill);
      font-size: 0.74rem;
      font-weight: 600;
    }

    .status-pill.ok {
      background: var(--success-soft);
      color: var(--success);
    }

    .status-pill.warn {
      background: var(--warning-soft);
      color: var(--warning);
    }

    .status-pill.muted {
      background: var(--surface-2);
      color: var(--text-muted);
    }

    .list-items {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      max-height: 180px;
      overflow-y: auto;
    }

    .list-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.35rem 0.55rem;
      border-radius: var(--radius-sm);
      background: var(--surface-0);
      border: 1px solid var(--border-subtle);
      font-family: var(--font-mono);
      font-size: 0.78rem;
    }

    .xml-toolbar {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      align-items: center;
      margin-bottom: 0.75rem;
    }

    .xml-list {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }

    .xml-entry {
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-sm);
      background: var(--surface-1);
      overflow: hidden;
    }

    .xml-entry summary {
      padding: 0.42rem 0.7rem;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.55rem;
      font-family: var(--font-mono);
      font-size: 0.78rem;
      list-style: none;
    }

    .xml-entry summary:hover {
      background: var(--surface-2);
    }

    .dir-badge {
      font-size: 0.68rem;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
      text-transform: uppercase;
      flex-shrink: 0;
    }

    .dir-badge.in {
      background: var(--success-soft);
      color: var(--success);
    }

    .dir-badge.out {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .xml-preview {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--text-secondary);
    }

    .xml-time {
      color: var(--text-muted);
      font-size: 0.72rem;
      flex-shrink: 0;
    }

    pre.xml-code {
      margin: 0;
      padding: 0.7rem 0.85rem;
      border-top: 1px solid var(--border-subtle);
      background: var(--surface-0);
      font-family: var(--font-mono);
      font-size: 0.76rem;
      line-height: 1.45;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-all;
    }

    .pubsub-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 1rem;
    }

    @media (max-width: 960px) {
      .pubsub-layout {
        grid-template-columns: 1fr;
      }
    }

    .muted {
      color: var(--text-muted);
      font-size: 0.8rem;
    }
  `

  @property({ type: String }) activeTab: InspectorTab = "tools"
  @property({ type: Boolean }) connected = false
  @property({ attribute: false }) connection?: XMPPConnection
  @property({ attribute: false }) disco?: DiscoPlugin
  @property({ attribute: false }) pubsub?: PubSubPlugin
  @property({ attribute: false }) adHocCommands?: AdHocCommandsPlugin
  @property({ attribute: false }) registration?: RegistrationPlugin

  @property({ attribute: false }) smSummary: SmSummary = {
    enabled: false,
    incoming: 0,
    outgoing: 0,
    unacked: 0,
    resumedCount: 0,
  }
  @property({ type: Boolean }) carbonsEnabled = false
  @property({ type: Number }) lastPingRtt?: number
  @property({ type: Boolean }) keepaliveRunning = false
  @property({ attribute: false }) pingHistory: Array<{ target: string; rttMs: number; at: Date }> = []

  @property({ type: Boolean }) csiSupported = false
  @property({ type: String }) csiState: ClientState = "active"
  @property({ attribute: false }) idleSince?: Date

  @property({ attribute: false }) blocklist: string[] = []
  @property({ type: String }) ownAvatarUrl = ""
  @property({ type: String }) ownAvatarHash = ""
  @property({ type: String }) ownJid = ""
  @property({ type: String }) ownNickname = ""
  @property({ attribute: false }) ownVCard4?: VCard4
  @property({ attribute: false }) ownVCard?: VCard
  @property({ attribute: false }) mdsEntries: MdsDisplayedEntry[] = []
  @property({ type: Boolean }) pushSupported?: boolean
  @property({ attribute: false }) pushRegistration?: PushRegistration
  @property({ attribute: false }) uploadService?: UploadServiceInfo

  @property({ attribute: false }) xmlLogs: XmlLogEntry[] = []
  @property({ type: Boolean }) xmlPaused = false
  @property({ attribute: false }) pubsubLogs: PubSubLogEntry[] = []

  @state() private pingTarget = ""
  @state() private blockInput = ""
  @state() private xmlFilterDir: "all" | "in" | "out" = "all"
  @state() private xmlSearch = ""

  // Profile / Nickname / vCard4 / vCard drafts
  @state() private nickDraft = ""
  @state() private vc4Fn = ""
  @state() private vc4Email = ""
  @state() private vc4Role = ""
  @state() private vc4Org = ""
  @state() private vcFn = ""
  @state() private vcEmail = ""

  // XEP-0357 Push Notifications drafts
  @state() private pushServiceJid = ""
  @state() private pushNode = ""
  @state() private pushSecret = ""

  // XEP-0050 Ad-Hoc Commands state
  @state() private cmdTarget = ""
  @state() private cmdList: DiscoItem[] = []
  @state() private cmdResponse?: AdHocCommandResponse
  @state() private cmdFormValues: Record<string, string> = {}
  @state() private cmdBusy = false
  @state() private cmdError = ""

  // XEP-0077 Registration state
  @state() private regTarget = ""
  @state() private regInfo?: RegistrationRequirements
  @state() private regNewPassword = ""
  @state() private regOutput = ""
  @state() private regBusy = false

  // PubSub explorer state
  @state() private psNode = "urn:xmpp:bookmarks:1"
  @state() private psTo = ""
  @state() private psItemId = ""
  @state() private psPayloadXml = '<note xmlns="urn:example:test">Hello from Ideal Fortnight</note>'
  @state() private psOutput = ""
  @state() private psBusy = false

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("ownNickname") && !this.nickDraft) {
      this.nickDraft = this.ownNickname
    }
    if (changed.has("ownVCard4") && this.ownVCard4) {
      this.vc4Fn = this.ownVCard4.fn ?? ""
      this.vc4Email = this.ownVCard4.emails?.[0] ?? ""
      this.vc4Role = this.ownVCard4.role ?? ""
      this.vc4Org = this.ownVCard4.org ?? ""
    }
    if (changed.has("ownVCard") && this.ownVCard) {
      this.vcFn = this.ownVCard.fn ?? ""
      this.vcEmail = this.ownVCard.email ?? ""
    }
  }

  private async runListCommands() {
    if (!this.adHocCommands) return
    const target = this.cmdTarget.trim() || this.connection?.context.domain || ""
    if (!target) return
    this.cmdBusy = true
    this.cmdError = ""
    try {
      this.cmdList = await this.adHocCommands.listCommands(target)
      if (this.cmdList.length === 0) {
        this.cmdError = `No Ad-Hoc Commands advertised on ${target}`
      }
    } catch (err) {
      this.cmdError = err instanceof Error ? err.message : String(err)
    } finally {
      this.cmdBusy = false
    }
  }

  private seedCommandForm(resp: AdHocCommandResponse) {
    const vals: Record<string, string> = {}
    const form = resp.forms[0]
    if (form) {
      for (const f of form.fields) {
        if (f.var && f.var !== "FORM_TYPE") {
          vals[f.var] = f.values[0] ?? ""
        }
      }
    }
    this.cmdFormValues = vals
  }

  private async runExecuteCommand(node: string, action: "execute" | "next" | "prev" | "complete" | "cancel" = "execute") {
    if (!this.adHocCommands) return
    const target = this.cmdTarget.trim() || this.connection?.context.domain || ""
    if (!target) return
    this.cmdBusy = true
    this.cmdError = ""
    try {
      let resp: AdHocCommandResponse
      if (action === "execute") {
        resp = await this.adHocCommands.executeCommand(target, node)
      } else if (this.cmdResponse) {
        if (action === "cancel") {
          resp = await this.adHocCommands.cancelCommand(target, this.cmdResponse)
        } else {
          const formType = this.cmdResponse.forms[0]?.formType
          const formEl = formType ? buildSubmitForm(formType, this.cmdFormValues) : undefined
          resp =
            action === "next"
              ? await this.adHocCommands.nextStage(target, this.cmdResponse, formEl)
              : action === "prev"
                ? await this.adHocCommands.prevStage(target, this.cmdResponse, formEl)
                : await this.adHocCommands.completeCommand(target, this.cmdResponse, formEl)
        }
      } else {
        return
      }
      this.cmdResponse = resp
      this.seedCommandForm(resp)
    } catch (err) {
      this.cmdError = err instanceof Error ? err.message : String(err)
    } finally {
      this.cmdBusy = false
    }
  }

  private async runQueryRegistration() {
    if (!this.registration) return
    this.regBusy = true
    this.regOutput = ""
    try {
      const target = this.regTarget.trim() || this.connection?.context.domain || undefined
      this.regInfo = await this.registration.getRegistrationInfo(target)
      this.regOutput = `Fields: ${this.regInfo.fields.join(", ") || "(none)"}${this.regInfo.registered ? " (already registered)" : ""}`
    } catch (err) {
      this.regOutput = `Error: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.regBusy = false
    }
  }

  private async runChangePassword() {
    if (!this.registration || !this.regNewPassword.trim() || !this.ownJid) return
    this.regBusy = true
    this.regOutput = ""
    try {
      const username = this.ownJid.split("@")[0]
      await this.registration.changePassword(username, this.regNewPassword, this.regTarget.trim() || undefined)
      this.regNewPassword = ""
      this.regOutput = `Password changed for ${username}`
    } catch (err) {
      this.regOutput = `Error: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.regBusy = false
    }
  }

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }))
  }

  private async runPubSubGetItems() {
    if (!this.pubsub || !this.psNode.trim()) return
    this.psBusy = true
    try {
      const items = await this.pubsub.getItems(this.psNode.trim(), {
        ...(this.psTo.trim() ? { to: this.psTo.trim() } : {}),
      })
      if (items.length === 0) {
        this.psOutput = "(no items returned)"
      } else {
        this.psOutput = items
          .map((item) => `--- item id="${item.id ?? ""}" ---\n${prettyPrintXml(serializeElement(item.raw))}`)
          .join("\n\n")
      }
    } catch (err) {
      this.psOutput = `Error: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.psBusy = false
    }
  }

  private async runPubSubPublish() {
    if (!this.pubsub || !this.psNode.trim() || !this.psPayloadXml.trim()) return
    this.psBusy = true
    try {
      const parsed = parseXml(this.psPayloadXml.trim())
      const attrs: Record<string, string> = {}
      for (const attr of Array.from(parsed.attributes)) {
        attrs[attr.name] = attr.value
      }
      const el = createElement(parsed.tagName, attrs, parsed.textContent ?? undefined)
      const returnedId = await this.pubsub.publish(
        this.psNode.trim(),
        this.psItemId.trim() || undefined,
        el,
        undefined,
        this.psTo.trim() || undefined
      )
      this.psOutput = `Published item id="${returnedId ?? "(server-generated)"}"\n${renderXml(el)}`
    } catch (err) {
      this.psOutput = `Error: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.psBusy = false
    }
  }

  private async runPubSubRetract() {
    if (!this.pubsub || !this.psNode.trim() || !this.psItemId.trim()) return
    this.psBusy = true
    try {
      await this.pubsub.retractItem(this.psNode.trim(), this.psItemId.trim(), true, this.psTo.trim() || undefined)
      this.psOutput = `Retracted item id="${this.psItemId.trim()}" from ${this.psNode.trim()}`
    } catch (err) {
      this.psOutput = `Error: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      this.psBusy = false
    }
  }

  private renderToolsTab() {
    return html`
      <div class="tools-grid">
        <!-- XEP-0199 Ping -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">XMPP Ping & Keepalive</span>
            <span class="xep-tag">XEP-0199</span>
          </div>
          <div class="row">
            <span class="status-pill ${this.lastPingRtt !== undefined ? "ok" : "muted"}">
              RTT: ${this.lastPingRtt !== undefined ? `${this.lastPingRtt} ms` : "—"}
            </span>
            <span class="status-pill ${this.keepaliveRunning ? "ok" : "muted"}">
              Keepalive: ${this.keepaliveRunning ? "ON" : "OFF"}
            </span>
          </div>
          <div class="row">
            <button class="primary" ?disabled=${!this.connected} @click=${() => this.emit("ping-target", undefined)}>Ping Server</button>
            <button ?disabled=${!this.connected} @click=${() => this.emit("toggle-keepalive")}>
              ${this.keepaliveRunning ? "Stop Keepalive" : "Start Keepalive"}
            </button>
          </div>
          <form
            class="row"
            @submit=${(e: SubmitEvent) => {
              e.preventDefault()
              if (this.pingTarget.trim()) {
                this.emit("ping-target", this.pingTarget.trim())
              }
            }}
          >
            <input
              class="mono"
              style="flex:1;"
              type="text"
              placeholder="Custom JID to ping…"
              .value=${this.pingTarget}
              @input=${(e: Event) => {
                this.pingTarget = (e.target as HTMLInputElement).value
              }}
            />
            <button type="submit" ?disabled=${!this.connected || !this.pingTarget.trim()}>Ping JID</button>
          </form>
          ${
            this.pingHistory.length > 0
              ? html`
                  <div class="list-items">
                    ${this.pingHistory.slice(0, 5).map(
                      (p) => html`
                        <div class="list-row">
                          <span>${p.target}</span>
                          <span>${p.rttMs} ms</span>
                        </div>
                      `
                    )}
                  </div>
                `
              : nothing
          }
        </div>

        <!-- XEP-0352 CSI -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Client State Indication</span>
            <span class="xep-tag">XEP-0352</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">Server Support</span>
            <span class="kv-val">${this.csiSupported ? "advertised" : "not advertised"}</span>
            <span class="kv-key">Current State</span>
            <span class="kv-val">${this.csiState}</span>
            <span class="kv-key">Tab Visibility</span>
            <span class="kv-val">auto-bound</span>
            <span class="kv-key">Idle (XEP-0319)</span>
            <span class="kv-val">${this.idleSince ? this.idleSince.toLocaleTimeString() : "active"}</span>
          </div>
          <div class="row">
            <button
              class=${this.csiState === "active" ? "primary" : ""}
              ?disabled=${!this.connected || !this.csiSupported}
              @click=${() => this.emit("csi-set", "active")}
            >
              Set Active
            </button>
            <button
              class=${this.csiState === "inactive" ? "primary" : ""}
              ?disabled=${!this.connected || !this.csiSupported}
              @click=${() => this.emit("csi-set", "inactive")}
            >
              Set Inactive
            </button>
            <button ?disabled=${!this.connected} @click=${() => this.emit("toggle-idle")}>
              ${this.idleSince ? "Clear Idle" : "Set Idle"}
            </button>
          </div>
        </div>

        <!-- XEP-0198 Stream Management -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Stream Management</span>
            <span class="xep-tag">XEP-0198</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">Status</span>
            <span class="kv-val">${this.smSummary.enabled ? "enabled" : "disabled"}</span>
            <span class="kv-key">Stream ID</span>
            <span class="kv-val">${this.smSummary.id ?? "—"}</span>
            <span class="kv-key">Handled (in / out)</span>
            <span class="kv-val">${this.smSummary.incoming} / ${this.smSummary.outgoing}</span>
            <span class="kv-key">Unacked / Resumed</span>
            <span class="kv-val">${this.smSummary.unacked} / ${this.smSummary.resumedCount}</span>
          </div>
          <div class="row">
            <button ?disabled=${!this.smSummary.enabled} @click=${() => this.emit("sm-request-ack")}>Request Ack (&lt;r/&gt;)</button>
            <button class="danger" ?disabled=${!this.connected} @click=${() => this.emit("sm-simulate-drop")}>
              Simulate Drop & Resume
            </button>
          </div>
        </div>

        <!-- XEP-0280 Carbons & XEP-0363 HTTP Upload -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Carbons & HTTP Upload</span>
            <span class="xep-tag">XEP-0280 / 0363</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">Carbons</span>
            <span class="kv-val">${this.carbonsEnabled ? "enabled" : "disabled"}</span>
            <span class="kv-key">Upload Service</span>
            <span class="kv-val">${this.uploadService?.jid ?? "not discovered"}</span>
            <span class="kv-key">Max File Size</span>
            <span class="kv-val">${formatBytes(this.uploadService?.maxFileSize)}</span>
          </div>
          <div class="row">
            <button ?disabled=${!this.connected} @click=${() => this.emit("toggle-carbons")}>
              ${this.carbonsEnabled ? "Disable Carbons" : "Enable Carbons"}
            </button>
            <button class="primary" ?disabled=${!this.connected} @click=${() => this.emit("discover-upload")}>
              Discover Upload Service
            </button>
          </div>
        </div>

        <!-- XEP-0084 User Avatar -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">PEP User Avatar</span>
            <span class="xep-tag">XEP-0084</span>
          </div>
          <div class="row">
            <avatar-badge .label=${this.ownJid || "Me"} .seed=${this.ownJid} .src=${this.ownAvatarUrl} .size=${48}></avatar-badge>
            <div class="row">
              <button class="primary" ?disabled=${!this.connected} @click=${() => this.emit("pick-avatar")}>Upload Avatar</button>
              <button class="danger" ?disabled=${!this.connected || !this.ownAvatarUrl} @click=${() => this.emit("clear-avatar")}>
                Clear
              </button>
            </div>
          </div>
          <div class="muted">Publishes SHA-1 hashed image data & metadata to PEP nodes.</div>
        </div>

        <!-- XEP-0191 Blocking Command -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Blocking Command</span>
            <span class="xep-tag">XEP-0191</span>
          </div>
          <form
            class="row"
            @submit=${(e: SubmitEvent) => {
              e.preventDefault()
              const jid = this.blockInput.trim()
              if (!jid) return
              this.emit("block-jid", jid)
              this.blockInput = ""
            }}
          >
            <input
              class="mono"
              style="flex:1;"
              type="text"
              placeholder="spammer@ideal-fortnight.example"
              .value=${this.blockInput}
              @input=${(e: Event) => {
                this.blockInput = (e.target as HTMLInputElement).value
              }}
            />
            <button type="submit" class="danger" ?disabled=${!this.connected || !this.blockInput.trim()}>Block</button>
          </form>
          <div class="row">
            <button ?disabled=${!this.connected} @click=${() => this.emit("refresh-blocklist")}>Refresh</button>
            <button class="danger" ?disabled=${!this.connected || this.blocklist.length === 0} @click=${() => this.emit("unblock-all")}>
              Unblock All (${this.blocklist.length})
            </button>
          </div>
          <div class="list-items">
            ${
              this.blocklist.length > 0
                ? this.blocklist.map(
                    (jid) => html`
                      <div class="list-row">
                        <span>${jid}</span>
                        <button @click=${() => this.emit("unblock-jid", jid)}>Unblock</button>
                      </div>
                    `
                  )
                : html`<div class="muted">No blocked JIDs</div>`
            }
          </div>
        </div>

        <!-- XEP-0172 PEP User Nickname -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">PEP User Nickname</span>
            <span class="xep-tag">XEP-0172</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">Current Nick</span>
            <span class="kv-val">${this.ownNickname || "(unset)"}</span>
          </div>
          <form
            class="row"
            @submit=${(e: SubmitEvent) => {
              e.preventDefault()
              if (this.nickDraft.trim()) {
                this.emit("set-nickname", this.nickDraft.trim())
              }
            }}
          >
            <input
              style="flex: 1;"
              type="text"
              placeholder="Display nickname…"
              .value=${this.nickDraft}
              @input=${(e: Event) => {
                this.nickDraft = (e.target as HTMLInputElement).value
              }}
            />
            <button type="submit" class="primary" ?disabled=${!this.connected || !this.nickDraft.trim()}>Publish</button>
          </form>
          <div class="row">
            <button ?disabled=${!this.connected} @click=${() => this.emit("fetch-nickname")}>Fetch</button>
            <button class="danger" ?disabled=${!this.connected || !this.ownNickname} @click=${() => this.emit("clear-nickname")}>
              Clear
            </button>
          </div>
        </div>

        <!-- XEP-0292 PEP vCard4 Profile -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">vCard4 Profile (PEP)</span>
            <span class="xep-tag">XEP-0292</span>
          </div>
          <div class="row">
            <input
              style="flex: 1;"
              type="text"
              placeholder="Full Name (fn)"
              .value=${this.vc4Fn}
              @input=${(e: Event) => {
                this.vc4Fn = (e.target as HTMLInputElement).value
              }}
            />
            <input
              style="flex: 1;"
              type="email"
              placeholder="Email"
              .value=${this.vc4Email}
              @input=${(e: Event) => {
                this.vc4Email = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="row">
            <input
              style="flex: 1;"
              type="text"
              placeholder="Role"
              .value=${this.vc4Role}
              @input=${(e: Event) => {
                this.vc4Role = (e.target as HTMLInputElement).value
              }}
            />
            <input
              style="flex: 1;"
              type="text"
              placeholder="Organization"
              .value=${this.vc4Org}
              @input=${(e: Event) => {
                this.vc4Org = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="row">
            <button ?disabled=${!this.connected} @click=${() => this.emit("fetch-vcard4")}>Fetch</button>
            <button
              class="primary"
              ?disabled=${!this.connected}
              @click=${() =>
                this.emit("save-vcard4", {
                  ...(this.vc4Fn.trim() ? { fn: this.vc4Fn.trim() } : {}),
                  ...(this.vc4Email.trim() ? { emails: [this.vc4Email.trim()] } : {}),
                  ...(this.vc4Role.trim() ? { role: this.vc4Role.trim() } : {}),
                  ...(this.vc4Org.trim() ? { org: this.vc4Org.trim() } : {}),
                })}
            >
              Publish
            </button>
            <button class="danger" ?disabled=${!this.connected} @click=${() => this.emit("clear-vcard4")}>Clear</button>
          </div>
        </div>

        <!-- XEP-0054 / 0153 vCard-Temp & Avatar Hash -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">vCard-Temp & Avatar Hash</span>
            <span class="xep-tag">XEP-0054 / 0153</span>
          </div>
          <div class="kv-grid">
            <span class="kv-key">SHA-1 Photo Hash</span>
            <span class="kv-val">${this.ownAvatarHash || "—"}</span>
          </div>
          <div class="row">
            <input
              style="flex: 1;"
              type="text"
              placeholder="Full Name (FN)"
              .value=${this.vcFn}
              @input=${(e: Event) => {
                this.vcFn = (e.target as HTMLInputElement).value
              }}
            />
            <input
              style="flex: 1;"
              type="email"
              placeholder="Email"
              .value=${this.vcEmail}
              @input=${(e: Event) => {
                this.vcEmail = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="row">
            <button ?disabled=${!this.connected} @click=${() => this.emit("fetch-vcard")}>Fetch vCard</button>
            <button
              class="primary"
              ?disabled=${!this.connected}
              @click=${() =>
                this.emit("save-vcard", {
                  ...(this.vcFn.trim() ? { fn: this.vcFn.trim() } : {}),
                  ...(this.vcEmail.trim() ? { email: this.vcEmail.trim() } : {}),
                })}
            >
              Save vCard
            </button>
            <button ?disabled=${!this.connected} @click=${() => this.emit("broadcast-vcard-avatar")}>Broadcast XEP-0153</button>
          </div>
        </div>

        <!-- XEP-0490 Message Displayed Sync (MDS) -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Message Displayed Sync</span>
            <span class="xep-tag">XEP-0490</span>
          </div>
          <div class="row">
            <button class="primary" ?disabled=${!this.connected} @click=${() => this.emit("fetch-mds")}>Sync Read State</button>
            <span class="status-pill ${this.mdsEntries.length > 0 ? "ok" : "muted"}">${this.mdsEntries.length} chat(s)</span>
          </div>
          <div class="list-items">
            ${
              this.mdsEntries.length > 0
                ? this.mdsEntries.map(
                    (entry) => html`
                      <div class="list-row">
                        <span title=${`by: ${entry.by}`}>${entry.chatJid} → ${entry.stanzaId.slice(0, 12)}</span>
                        <button @click=${() => this.emit("clear-mds", entry.chatJid)}>Clear</button>
                      </div>
                    `
                  )
                : html`<div class="muted">No synced read markers yet</div>`
            }
          </div>
        </div>

        <!-- XEP-0357 Push Notifications -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Push Notifications</span>
            <span class="xep-tag">XEP-0357</span>
          </div>
          <div class="row">
            <span class="status-pill ${this.pushSupported ? "ok" : "muted"}">
              Server: ${this.pushSupported === undefined ? "unchecked" : this.pushSupported ? "supported" : "unsupported"}
            </span>
            <span class="status-pill ${this.pushRegistration ? "ok" : "muted"}">
              ${this.pushRegistration ? `Active (${this.pushRegistration.node})` : "Disabled"}
            </span>
          </div>
          <div class="row">
            <input
              class="mono"
              style="flex: 1;"
              type="text"
              placeholder="Push service JID (e.g. push.example.com)"
              .value=${this.pushServiceJid}
              @input=${(e: Event) => {
                this.pushServiceJid = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="row">
            <input
              class="mono"
              style="flex: 1;"
              type="text"
              placeholder="Node ID"
              .value=${this.pushNode}
              @input=${(e: Event) => {
                this.pushNode = (e.target as HTMLInputElement).value
              }}
            />
            <input
              class="mono"
              style="flex: 1;"
              type="text"
              placeholder="Secret (optional)"
              .value=${this.pushSecret}
              @input=${(e: Event) => {
                this.pushSecret = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <div class="row">
            <button ?disabled=${!this.connected} @click=${() => this.emit("check-push-support")}>Check Support</button>
            <button
              class="primary"
              ?disabled=${!this.connected || !this.pushServiceJid.trim() || !this.pushNode.trim()}
              @click=${() =>
                this.emit("enable-push", {
                  jid: this.pushServiceJid.trim(),
                  node: this.pushNode.trim(),
                  ...(this.pushSecret.trim() ? { secret: this.pushSecret.trim() } : {}),
                })}
            >
              Enable
            </button>
            <button class="danger" ?disabled=${!this.connected || !this.pushRegistration} @click=${() => this.emit("disable-push")}>
              Disable
            </button>
          </div>
        </div>

        <!-- XEP-0050 Ad-Hoc Commands -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Ad-Hoc Commands</span>
            <span class="xep-tag">XEP-0050</span>
          </div>
          <div class="row">
            <input
              class="mono"
              style="flex: 1;"
              type="text"
              placeholder="Target JID (blank = server domain)"
              .value=${this.cmdTarget}
              @input=${(e: Event) => {
                this.cmdTarget = (e.target as HTMLInputElement).value
              }}
            />
            <button class="primary" ?disabled=${!this.connected || this.cmdBusy} @click=${() => void this.runListCommands()}>
              List
            </button>
          </div>
          ${this.cmdError ? html`<div class="muted" style="color: var(--danger);">${this.cmdError}</div>` : nothing}
          ${
            this.cmdList.length > 0
              ? html`
                  <div class="list-items">
                    ${this.cmdList.map(
                      (item) => html`
                        <div class="list-row">
                          <span title=${item.node ?? ""}>${item.name || item.node}</span>
                          <button ?disabled=${this.cmdBusy || !item.node} @click=${() => item.node && void this.runExecuteCommand(item.node)}>
                            Run
                          </button>
                        </div>
                      `
                    )}
                  </div>
                `
              : nothing
          }
          ${
            this.cmdResponse
              ? html`
                  <div class="kv-grid">
                    <span class="kv-key">Node / Status</span>
                    <span class="kv-val">${this.cmdResponse.node} · ${this.cmdResponse.status}</span>
                  </div>
                  ${this.cmdResponse.notes.map((n) => html`<div class="muted">[${n.type}] ${n.text}</div>`)}
                  ${this.cmdResponse.forms[0]?.fields
                    .filter((f) => f.var && f.var !== "FORM_TYPE" && f.type !== "hidden")
                    .map(
                      (f) => html`
                        <div class="row">
                          <span class="kv-key" style="min-width: 90px;">${f.label || f.var}</span>
                          <input
                            style="flex: 1;"
                            type="text"
                            .value=${this.cmdFormValues[f.var ?? ""] ?? ""}
                            @input=${(e: Event) => {
                              if (!f.var) return
                              this.cmdFormValues = { ...this.cmdFormValues, [f.var]: (e.target as HTMLInputElement).value }
                            }}
                          />
                        </div>
                      `
                    )}
                  ${
                    this.cmdResponse.status === "executing"
                      ? html`
                          <div class="row">
                            <button
                              class="primary"
                              ?disabled=${this.cmdBusy}
                              @click=${() => this.cmdResponse && void this.runExecuteCommand(this.cmdResponse.node, "complete")}
                            >
                              Complete
                            </button>
                            <button
                              ?disabled=${this.cmdBusy}
                              @click=${() => this.cmdResponse && void this.runExecuteCommand(this.cmdResponse.node, "next")}
                            >
                              Next
                            </button>
                            <button
                              class="danger"
                              ?disabled=${this.cmdBusy}
                              @click=${() => this.cmdResponse && void this.runExecuteCommand(this.cmdResponse.node, "cancel")}
                            >
                              Cancel
                            </button>
                          </div>
                        `
                      : nothing
                  }
                `
              : nothing
          }
        </div>

        <!-- XEP-0077 In-Band Registration -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">In-Band Registration</span>
            <span class="xep-tag">XEP-0077</span>
          </div>
          <div class="row">
            <input
              class="mono"
              style="flex: 1;"
              type="text"
              placeholder="Service JID (blank = server domain)"
              .value=${this.regTarget}
              @input=${(e: Event) => {
                this.regTarget = (e.target as HTMLInputElement).value
              }}
            />
            <button ?disabled=${!this.connected || this.regBusy} @click=${() => void this.runQueryRegistration()}>Query Info</button>
          </div>
          <form
            class="row"
            @submit=${(e: SubmitEvent) => {
              e.preventDefault()
              void this.runChangePassword()
            }}
          >
            <input
              style="flex: 1;"
              type="password"
              placeholder="New password…"
              .value=${this.regNewPassword}
              @input=${(e: Event) => {
                this.regNewPassword = (e.target as HTMLInputElement).value
              }}
            />
            <button type="submit" class="primary" ?disabled=${!this.connected || this.regBusy || !this.regNewPassword.trim()}>
              Change Password
            </button>
          </form>
          ${this.regInfo?.instructions ? html`<div class="muted">${this.regInfo.instructions}</div>` : nothing}
          ${this.regInfo?.oobUrl ? html`<a class="muted" href=${this.regInfo.oobUrl} target="_blank" rel="noopener noreferrer">${this.regInfo.oobUrl}</a>` : nothing}
          ${this.regOutput ? html`<div class="muted">${this.regOutput}</div>` : nothing}
        </div>
      </div>
    `
  }

  private renderPubSubTab() {
    return html`
      <div class="pubsub-layout">
        <div class="card">
          <div class="card-header">
            <span class="card-title">PubSub / PEP Explorer</span>
            <span class="xep-tag">XEP-0060 / 0163</span>
          </div>
          <div class="row">
            <button
              @click=${() => {
                this.psNode = "urn:xmpp:bookmarks:1"
              }}
            >
              Bookmarks
            </button>
            <button
              @click=${() => {
                this.psNode = "urn:xmpp:avatar:metadata"
              }}
            >
              Avatar Metadata
            </button>
            <button
              @click=${() => {
                this.psNode = "urn:xmpp:avatar:data"
              }}
            >
              Avatar Data
            </button>
            <button
              @click=${() => {
                this.psNode = "http://jabber.org/protocol/nick"
              }}
            >
              Nickname
            </button>
            <button
              @click=${() => {
                this.psNode = "urn:xmpp:vcard4"
              }}
            >
              vCard4
            </button>
            <button
              @click=${() => {
                this.psNode = "urn:xmpp:mds:displayed:0"
              }}
            >
              MDS Displayed
            </button>
          </div>
          <input
            class="mono"
            type="text"
            placeholder="Node name (e.g. urn:xmpp:bookmarks:1)"
            .value=${this.psNode}
            @input=${(e: Event) => {
              this.psNode = (e.target as HTMLInputElement).value
            }}
          />
          <div class="row">
            <input
              class="mono"
              style="flex: 1;"
              type="text"
              placeholder="Target JID (blank = own PEP)"
              .value=${this.psTo}
              @input=${(e: Event) => {
                this.psTo = (e.target as HTMLInputElement).value
              }}
            />
            <input
              class="mono"
              style="width: 140px;"
              type="text"
              placeholder="Item ID (opt)"
              .value=${this.psItemId}
              @input=${(e: Event) => {
                this.psItemId = (e.target as HTMLInputElement).value
              }}
            />
          </div>
          <textarea
            class="mono"
            rows="3"
            placeholder="Payload XML element for publish…"
            .value=${this.psPayloadXml}
            @input=${(e: Event) => {
              this.psPayloadXml = (e.target as HTMLTextAreaElement).value
            }}
          ></textarea>
          <div class="row">
            <button class="primary" ?disabled=${!this.connected || this.psBusy} @click=${() => void this.runPubSubGetItems()}>
              Get Items
            </button>
            <button ?disabled=${!this.connected || this.psBusy} @click=${() => void this.runPubSubPublish()}>Publish Item</button>
            <button class="danger" ?disabled=${!this.connected || this.psBusy || !this.psItemId.trim()} @click=${() => void this.runPubSubRetract()}>
              Retract Item
            </button>
          </div>
          ${this.psOutput ? html`<pre class="xml-code">${this.psOutput}</pre>` : nothing}
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">Live PEP / PubSub Events</span>
            <span class="tab-badge">${this.pubsubLogs.length}</span>
          </div>
          ${
            this.pubsubLogs.length === 0
              ? html`<div class="muted">No PubSub/PEP notifications received yet.</div>`
              : html`
                  <div class="xml-list">
                    ${this.pubsubLogs.map(
                      (ev) => html`
                        <div class="list-row" style="flex-direction: column; align-items: stretch; gap: 2px;">
                          <div class="row" style="justify-content: space-between;">
                            <strong>${ev.node}</strong>
                            <span class="xml-time">${ev.type} · ${ev.timestamp.toLocaleTimeString()}</span>
                          </div>
                          <div class="muted">${ev.from ? `from ${ev.from} — ` : ""}${ev.summary}</div>
                        </div>
                      `
                    )}
                  </div>
                `
          }
        </div>
      </div>
    `
  }

  private renderXmlTab() {
    const query = this.xmlSearch.trim().toLowerCase()
    const filtered = this.xmlLogs.filter((entry) => {
      if (this.xmlFilterDir !== "all" && entry.direction !== this.xmlFilterDir) return false
      if (query && !entry.xml.toLowerCase().includes(query) && !entry.tagName.toLowerCase().includes(query)) return false
      return true
    })

    return html`
      <div class="xml-toolbar">
        <input
          class="mono"
          style="flex: 1; min-width: 180px;"
          type="search"
          placeholder="Filter stanzas (tag, xmlns, JID, text…)"
          .value=${this.xmlSearch}
          @input=${(e: Event) => {
            this.xmlSearch = (e.target as HTMLInputElement).value
          }}
        />
        <select
          .value=${this.xmlFilterDir}
          @change=${(e: Event) => {
            this.xmlFilterDir = (e.target as HTMLSelectElement).value as "all" | "in" | "out"
          }}
        >
          <option value="all">All Traffic</option>
          <option value="in">Inbound Only</option>
          <option value="out">Outbound Only</option>
        </select>
        <button @click=${() => this.emit("toggle-xml-pause")}>${this.xmlPaused ? "Resume" : "Pause"}</button>
        <button class="danger" @click=${() => this.emit("clear-xml-logs")}>Clear</button>
      </div>

      <div class="xml-list">
        ${
          filtered.length === 0
            ? html`<div class="muted">No matching XML stanzas captured yet.</div>`
            : filtered.map(
                (entry) => html`
                  <details class="xml-entry">
                    <summary>
                      <span class="dir-badge ${entry.direction}">${entry.direction}</span>
                      <strong>&lt;${entry.tagName}&gt;</strong>
                      <span class="xml-preview">${entry.xml}</span>
                      <span class="xml-time">${entry.timestamp.toLocaleTimeString()}</span>
                    </summary>
                    <pre class="xml-code">${prettyPrintXml(entry.xml)}</pre>
                  </details>
                `
              )
        }
      </div>
    `
  }

  render() {
    return html`
      <div class="tabs">
        <button class="tab ${this.activeTab === "tools" ? "active" : ""}" @click=${() => this.emit("tab-change", "tools")}>
          Protocol Tools
        </button>
        <button class="tab ${this.activeTab === "pubsub" ? "active" : ""}" @click=${() => this.emit("tab-change", "pubsub")}>
          PubSub & PEP
          ${this.pubsubLogs.length > 0 ? html`<span class="tab-badge">${this.pubsubLogs.length}</span>` : nothing}
        </button>
        <button class="tab ${this.activeTab === "disco" ? "active" : ""}" @click=${() => this.emit("tab-change", "disco")}>
          Disco & Caps
        </button>
        <button class="tab ${this.activeTab === "xml" ? "active" : ""}" @click=${() => this.emit("tab-change", "xml")}>
          XML Console
          <span class="tab-badge">${this.xmlLogs.length}</span>
        </button>
      </div>

      <div class="content">
        ${this.activeTab === "tools" ? this.renderToolsTab() : nothing}
        ${this.activeTab === "pubsub" ? this.renderPubSubTab() : nothing}
        ${
          this.activeTab === "disco"
            ? html`<disco-server-section .connection=${this.connection} .disco=${this.disco}></disco-server-section>`
            : nothing
        }
        ${this.activeTab === "xml" ? this.renderXmlTab() : nothing}
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "inspector-panel": InspectorPanel
  }
}
