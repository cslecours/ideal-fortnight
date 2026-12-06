import { css, html, LitElement } from "lit"
import { customElement, property } from "lit/decorators.js"
import type { RosterContactView } from "../../models"
import "./RosterItem"

@customElement("roster-list")
export class RosterList extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .empty {
      padding: 0.65rem 1rem;
      font-size: 0.8rem;
      color: var(--text-muted);
    }
  `

  @property({ attribute: false }) roster: RosterContactView[] = []
  @property({ type: String }) selectedJid = ""

  render() {
    if (this.roster.length === 0) {
      return html`<div class="empty">No contacts yet</div>`
    }
    return html`
      ${this.roster.map(
        (item) => html`
          <roster-item
            @click=${() =>
              this.dispatchEvent(new CustomEvent<string>("selected", { detail: item.jid, bubbles: true, composed: true }))}
            ?selected=${this.selectedJid === item.jid}
            .jid=${item.jid}
            .name=${item.name || item.jid}
            .presence=${item.presence}
            .status=${item.status}
            .avatarUrl=${item.avatarUrl ?? ""}
            .chatState=${item.chatState}
            .isBlocked=${item.isBlocked}
            .unreadCount=${item.unreadCount}
          ></roster-item>
        `
      )}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "roster-list": RosterList
  }
}
