import { css, html, LitElement } from "lit"
import { customElement, property } from "lit/decorators.js"
import { type DiscoItem, type DiscoPlugin, type XMPPConnection, XMPPConnectionState } from "../../lib/index"

@customElement("disco-server-section")
export class DiscoServerSection extends LitElement {
  static styles = css`
    pre {
      margin: 2em;
      background-color: #555;
      padding: 1em;
      border-radius: 4px;
      overflow-x: auto;
    }
  `

  @property({ type: Object })
  connection?: XMPPConnection

  @property({ type: Object })
  disco?: DiscoPlugin

  @property({ type: Object })
  discoInfo: unknown = null

  @property({ type: Array })
  discoItems: DiscoItem[] = []

  @property({ type: Array })
  discoItemDetails: Array<{ jid: string; info: unknown; items: unknown }> = []

  @property({ type: String })
  clientCapsVer = ""

  private unsubscribeStatus?: () => void

  connectedCallback() {
    super.connectedCallback()
    if (this.disco) {
      this.disco.ready.then((ver) => {
        this.clientCapsVer = ver
      })
    }
    if (this.connection) {
      this.unsubscribeStatus = this.connection.onConnectionStatusChange((c: XMPPConnectionState) => {
        if (c !== XMPPConnectionState.Connected) return
        void this.fetchDisco()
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
    this.clientCapsVer = await this.disco.ready
    this.discoInfo = await this.disco.sendDiscoInfoQuery(domain)
    const items = await this.disco.sendDiscoItemQuery(domain)
    this.discoItems = items
    this.discoItemDetails = []
    for (const item of this.discoItems) {
      const info = await this.disco.sendDiscoInfoQuery(item.jid)
      const subItems = await this.disco.sendDiscoItemQuery(item.jid)
      this.discoItemDetails = [...this.discoItemDetails, { jid: item.jid, info, items: subItems }]
      this.requestUpdate()
    }
  }

  render() {
    return html`
      <div>
        <strong>Client Caps (XEP-0115)</strong> — <code>ver=${this.clientCapsVer || "..."}</code>
        <pre>${JSON.stringify(this.disco?.getOwnCapabilities() ?? null, undefined, 2)}</pre>
      </div>
      <div><strong>Server DISCO</strong></div>
      <pre>${JSON.stringify(this.discoInfo, undefined, 2)}</pre>
      <pre>${JSON.stringify(this.discoItems, undefined, 2)}</pre>
      <div>
        ${this.discoItemDetails.map((detail) => {
          return html`
              <div>
                <strong>${detail.jid}</strong>
                <pre>${JSON.stringify(detail.info, undefined, 2)}</pre>
                <pre>${JSON.stringify(detail.items, undefined, 2)}</pre>
              </div>
            `
        })}
      </div>
    `
  }
}
