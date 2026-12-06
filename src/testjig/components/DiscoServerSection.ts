import { css, html, LitElement, nothing } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import { type Capabilities, type DiscoItem, type DiscoPlugin, type XMPPConnection, XMPPConnectionState } from "../../lib/index"

interface DiscoDetail {
  jid: string
  name?: string
  info?: Capabilities
  items: DiscoItem[]
  error?: string
}

@customElement("disco-server-section")
export class DiscoServerSection extends LitElement {
  static styles = css`
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      color: var(--text-primary);
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      justify-content: space-between;
    }

    .query-form {
      display: flex;
      gap: 0.4rem;
      flex: 1;
      max-width: 440px;
    }

    input {
      flex: 1;
      min-width: 140px;
      padding: 0.45rem 0.65rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-0);
      color: var(--text-primary);
      font-family: var(--font-mono);
      font-size: 0.82rem;
      outline: none;
    }

    input:focus {
      border-color: var(--accent);
    }

    button {
      padding: 0.45rem 0.8rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.82rem;
      font-weight: 500;
      cursor: pointer;
    }

    button:hover:not(:disabled) {
      background: var(--surface-3);
    }

    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
    }

    button:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .card {
      background: var(--surface-1);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      padding: 0.9rem 1rem;
      box-shadow: var(--shadow-sm);
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }

    .card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
    }

    .card-title {
      font-weight: 600;
      font-size: 0.92rem;
    }

    code {
      font-family: var(--font-mono);
      font-size: 0.78rem;
      padding: 0.12rem 0.4rem;
      border-radius: 4px;
      background: var(--surface-2);
      color: var(--accent);
    }

    .pills {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
    }

    .pill {
      font-family: var(--font-mono);
      font-size: 0.72rem;
      padding: 0.18rem 0.5rem;
      border-radius: var(--radius-pill);
      background: var(--surface-2);
      color: var(--text-secondary);
      border: 1px solid var(--border-subtle);
    }

    .pill.identity {
      background: var(--accent-soft);
      color: var(--accent);
      border-color: transparent;
    }

    details {
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-sm);
      padding: 0.55rem 0.75rem;
      background: var(--surface-0);
    }

    summary {
      cursor: pointer;
      font-weight: 600;
      font-size: 0.85rem;
      font-family: var(--font-mono);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }

    .summary-meta {
      font-family: var(--font-family);
      font-weight: 400;
      font-size: 0.76rem;
      color: var(--text-muted);
    }

    .details-body {
      margin-top: 0.65rem;
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
    }

    .error {
      color: var(--danger);
      font-size: 0.82rem;
    }

    .muted {
      color: var(--text-muted);
      font-size: 0.82rem;
    }
  `

  @property({ attribute: false }) connection?: XMPPConnection
  @property({ attribute: false }) disco?: DiscoPlugin

  @state() private discoInfo?: Capabilities
  @state() private discoItems: DiscoItem[] = []
  @state() private discoItemDetails: DiscoDetail[] = []
  @state() private clientCapsVer = ""
  @state() private loading = false
  @state() private error = ""
  @state() private customJid = ""
  @state() private customResult?: DiscoDetail

  private unsubscribeStatus?: () => void

  connectedCallback() {
    super.connectedCallback()
    if (this.disco) {
      void this.disco.ready.then((ver) => {
        this.clientCapsVer = ver
      })
    }
    if (this.connection) {
      this.unsubscribeStatus = this.connection.onConnectionStatusChange((status: XMPPConnectionState) => {
        if (status === XMPPConnectionState.Connected && !this.discoInfo) {
          void this.fetchDisco()
        }
      })
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this.unsubscribeStatus?.()
  }

  async fetchDisco() {
    if (!this.connection || !this.disco) return
    const domain = this.connection.context?.domain
    if (!domain) return
    this.loading = true
    this.error = ""
    try {
      this.clientCapsVer = await this.disco.ready
      this.discoInfo = await this.disco.sendDiscoInfoQuery(domain)
      const items = await this.disco.sendDiscoItemQuery(domain)
      this.discoItems = items
      const details: DiscoDetail[] = []
      for (const item of items) {
        if (!item.jid) continue
        try {
          const info = await this.disco.sendDiscoInfoQuery(item.jid)
          let subItems: DiscoItem[] = []
          try {
            subItems = await this.disco.sendDiscoItemQuery(item.jid)
          } catch {
            // Many components don't implement disco#items
          }
          details.push({ jid: item.jid, name: item.name, info, items: subItems })
        } catch (err) {
          details.push({
            jid: item.jid,
            name: item.name,
            items: [],
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
      this.discoItemDetails = details
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err)
    } finally {
      this.loading = false
    }
  }

  private async queryCustomJid(e: SubmitEvent) {
    e.preventDefault()
    if (!this.disco || !this.customJid.trim()) return
    const target = this.customJid.trim()
    this.loading = true
    try {
      const info = await this.disco.sendDiscoInfoQuery(target)
      let items: DiscoItem[] = []
      try {
        items = await this.disco.sendDiscoItemQuery(target)
      } catch {
        // Optional
      }
      this.customResult = { jid: target, info, items }
    } catch (err) {
      this.customResult = {
        jid: target,
        items: [],
        error: err instanceof Error ? err.message : String(err),
      }
    } finally {
      this.loading = false
    }
  }

  private renderCapabilities(caps: Capabilities) {
    return html`
      ${
        caps.identities.length > 0
          ? html`
              <div class="pills">
                ${caps.identities.map(
                  (id) => html`<span class="pill identity">${id.category}/${id.type}${id.name ? ` (${id.name})` : ""}</span>`
                )}
              </div>
            `
          : nothing
      }
      <div class="pills">
        ${caps.features.map((f) => html`<span class="pill">${f}</span>`)}
      </div>
    `
  }

  render() {
    const ownCaps = this.disco?.getOwnCapabilities()
    const domain = this.connection?.context?.domain

    return html`
      <div class="toolbar">
        <form class="query-form" @submit=${this.queryCustomJid}>
          <input
            type="text"
            placeholder="Query any JID (e.g. conference.ideal-fortnight.example)"
            .value=${this.customJid}
            @input=${(e: Event) => {
              this.customJid = (e.target as HTMLInputElement).value
            }}
          />
          <button type="submit" ?disabled=${this.loading || !this.customJid.trim()}>Query</button>
        </form>
        <button class="primary" ?disabled=${this.loading || !domain} @click=${() => void this.fetchDisco()}>
          ${this.loading ? "Querying…" : "Refresh Server Disco"}
        </button>
      </div>

      ${this.error ? html`<div class="error">⚠ ${this.error}</div>` : nothing}

      ${
        this.customResult
          ? html`
              <div class="card">
                <div class="card-header">
                  <span class="card-title">Custom Query: <code>${this.customResult.jid}</code></span>
                </div>
                ${this.customResult.error ? html`<div class="error">${this.customResult.error}</div>` : nothing}
                ${this.customResult.info ? this.renderCapabilities(this.customResult.info) : nothing}
                ${
                  this.customResult.items.length > 0
                    ? html`
                        <div class="pills">
                          ${this.customResult.items.map((it) => html`<span class="pill">${it.jid}${it.name ? ` — ${it.name}` : ""}</span>`)}
                        </div>
                      `
                    : nothing
                }
              </div>
            `
          : nothing
      }

      <div class="card">
        <div class="card-header">
          <span class="card-title">Own Client Capabilities (XEP-0115)</span>
          <code>ver=${this.clientCapsVer || "…"}</code>
        </div>
        ${ownCaps ? this.renderCapabilities(ownCaps) : html`<div class="muted">Not initialized</div>`}
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Server Info ${domain ? html`<code>${domain}</code>` : nothing}</span>
          <span class="summary-meta">${this.discoInfo ? `${this.discoInfo.features.length} features` : "Not queried"}</span>
        </div>
        ${this.discoInfo ? this.renderCapabilities(this.discoInfo) : html`<div class="muted">Connect and click Refresh Server Disco.</div>`}
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Server Components & Services</span>
          <span class="summary-meta">${this.discoItems.length} items</span>
        </div>
        ${
          this.discoItemDetails.length > 0
            ? this.discoItemDetails.map(
                (detail) => html`
                  <details>
                    <summary>
                      <span>${detail.jid} ${detail.name ? html`<span class="summary-meta">— ${detail.name}</span>` : nothing}</span>
                      <span class="summary-meta">${detail.info ? `${detail.info.features.length} features` : detail.error ? "error" : ""}</span>
                    </summary>
                    <div class="details-body">
                      ${detail.error ? html`<div class="error">${detail.error}</div>` : nothing}
                      ${detail.info ? this.renderCapabilities(detail.info) : nothing}
                      ${
                        detail.items.length > 0
                          ? html`
                              <div class="summary-meta">Sub-items (${detail.items.length}):</div>
                              <div class="pills">
                                ${detail.items.map((sub) => html`<span class="pill">${sub.jid}${sub.name ? ` (${sub.name})` : ""}</span>`)}
                              </div>
                            `
                          : nothing
                      }
                    </div>
                  </details>
                `
              )
            : html`<div class="muted">No server items discovered yet.</div>`
        }
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "disco-server-section": DiscoServerSection
  }
}
