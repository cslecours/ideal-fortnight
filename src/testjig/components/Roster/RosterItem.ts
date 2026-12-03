import { css, html, LitElement, nothing } from "lit"
import { customElement, property } from "lit/decorators.js"
import type { ChatState } from "../../../lib/index"
import "../AvatarBadge"

@customElement("roster-item")
export class RosterItem extends LitElement {
  @property({ type: String }) jid = ""
  @property({ type: String }) name = ""
  @property({ type: String }) status = ""
  @property({ type: String }) presence = ""
  @property({ type: String }) avatarUrl = ""
  @property({ type: String }) chatState?: ChatState
  @property({ type: Boolean }) isBlocked = false
  @property({ type: Number }) unreadCount = 0
  @property({ type: Boolean, reflect: true }) selected = false

  static styles = css`
    :host {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding: 0.45rem 0.65rem;
      margin: 0 0.4rem;
      border-radius: var(--radius-md);
      cursor: pointer;
      transition: background 0.12s ease;
      user-select: none;
    }

    :host(:hover) {
      background: var(--surface-2);
    }

    :host([selected]) {
      background: var(--accent-soft);
    }

    .info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .top-row {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }

    .name {
      font-size: 0.88rem;
      font-weight: 500;
      color: var(--text-primary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    :host([selected]) .name {
      font-weight: 600;
      color: var(--accent);
    }

    .subline {
      font-size: 0.76rem;
      color: var(--text-secondary);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .subline.typing {
      color: var(--accent);
      font-style: italic;
    }

    .blocked-pill {
      font-size: 0.65rem;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: var(--radius-pill);
      background: var(--danger-soft);
      color: var(--danger);
      text-transform: uppercase;
      flex-shrink: 0;
    }

    .unread-badge {
      min-width: 18px;
      height: 18px;
      padding: 0 5px;
      border-radius: var(--radius-pill);
      background: var(--accent);
      color: var(--accent-text);
      font-size: 0.7rem;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
  `

  render() {
    const isTyping = this.chatState === "composing"
    const subtext = isTyping ? "typing…" : this.status || (this.presence ? this.presence : "offline")

    return html`
      <avatar-badge
        .label=${this.name || this.jid}
        .seed=${this.jid}
        .src=${this.avatarUrl}
        .presence=${this.presence}
        .showPresence=${true}
        .size=${34}
      ></avatar-badge>
      <div class="info">
        <div class="top-row">
          <span class="name" title=${this.jid}>${this.name || this.jid}</span>
          ${this.isBlocked ? html`<span class="blocked-pill">Blocked</span>` : nothing}
        </div>
        <div class="subline ${isTyping ? "typing" : ""}" title=${subtext}>${subtext}</div>
      </div>
      ${this.unreadCount > 0 ? html`<span class="unread-badge">${this.unreadCount}</span>` : nothing}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "roster-item": RosterItem
  }
}
