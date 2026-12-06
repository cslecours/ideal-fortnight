import { css, html, LitElement, nothing } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import {
  type ClientState,
  createElement,
  type DiscoPlugin,
  type PubSubPlugin,
  parseXml,
  render as renderXml,
  type UploadServiceInfo,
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

  @property({ attribute: false }) blocklist: string[] = []
  @property({ type: String }) ownAvatarUrl = ""
  @property({ type: String }) ownJid = ""
  @property({ attribute: false }) uploadService?: UploadServiceInfo

  @property({ attribute: false }) xmlLogs: XmlLogEntry[] = []
  @property({ type: Boolean }) xmlPaused = false
  @property({ attribute: false }) pubsubLogs: PubSubLogEntry[] = []

  @state() private pingTarget = ""
  @state() private blockInput = ""
  @state() private xmlFilterDir: "all" | "in" | "out" = "all"
  @state() private xmlSearch = ""

  // PubSub explorer state
  @state() private psNode = "urn:xmpp:bookmarks:1"
  @state() private psTo = ""
  @state() private psItemId = ""
  @state() private psPayloadXml = '<note xmlns="urn:example:test">Hello from Ideal Fortnight</note>'
  @state() private psOutput = ""
  @state() private psBusy = false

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
