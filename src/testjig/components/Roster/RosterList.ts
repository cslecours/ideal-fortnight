import { css, html, LitElement } from "lit"
import { customElement, property } from "lit/decorators.js"
import type { RosterItem } from "../../../lib/index"
import "./RosterItem"

@customElement("roster-list")
export class RosterList extends LitElement {
  @property({ type: Array, state: true }) roster: (RosterItem & { presence?: string; status?: string })[] = []
  @property({ type: String }) jid = ""

  static styles = css`
  :host {
    display:flex;
    flex-direction: column;
    flex: 1;
  }`

  render() {
    return html`
      ${this.roster.map(
        (item) =>
          html`
          <roster-item @click=${() => this.dispatchEvent(new CustomEvent<string>("selected", { detail: item.jid }))} 
            ?selected=${this.jid === item.jid} 
            .name=${item.name || item.jid} 
            .jid=${item.jid} 
            .presence=${item.presence ?? ""}
            .status=${item.status ?? ""}
            >
            ${item.name || item.jid}
          </roster-item>`
      )}`
  }
}
