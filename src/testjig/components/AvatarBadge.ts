import { css, html, LitElement, nothing } from "lit"
import { customElement, property } from "lit/decorators.js"

const AVATAR_PALETTE = ["#2563eb", "#7c3aed", "#db2777", "#0891b2", "#059669", "#d97706", "#e11d48", "#4f46e5"]

function hashString(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0
  }
  return Math.abs(hash)
}

function getInitials(label: string): string {
  const clean = label.trim()
  if (!clean) return "?"
  const local = clean.includes("@") ? clean.split("@")[0] : clean
  const parts = local.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return local.slice(0, 2).toUpperCase()
}

@customElement("avatar-badge")
export class AvatarBadge extends LitElement {
  static styles = css`
    :host {
      display: inline-flex;
      position: relative;
      flex-shrink: 0;
      user-select: none;
    }

    .avatar {
      width: var(--avatar-size, 34px);
      height: var(--avatar-size, 34px);
      border-radius: var(--radius-pill);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 600;
      font-size: calc(var(--avatar-size, 34px) * 0.38);
      color: var(--accent-text);
      overflow: hidden;
      letter-spacing: 0.02em;
    }

    .avatar.room {
      border-radius: var(--radius-md);
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .presence-dot {
      position: absolute;
      right: -1px;
      bottom: -1px;
      width: 10px;
      height: 10px;
      border-radius: var(--radius-pill);
      border: 2px solid var(--surface-1);
      background: var(--status-offline);
    }

    .presence-dot[data-presence="chat"],
    .presence-dot[data-presence="available"],
    .presence-dot[data-presence="online"] {
      background: var(--status-online);
    }

    .presence-dot[data-presence="away"] {
      background: var(--status-away);
    }

    .presence-dot[data-presence="xa"] {
      background: var(--status-xa);
    }

    .presence-dot[data-presence="dnd"] {
      background: var(--status-dnd);
    }
  `

  @property({ type: String }) label = ""
  @property({ type: String }) seed = ""
  @property({ type: String }) src = ""
  @property({ type: String }) presence = ""
  @property({ type: Boolean }) showPresence = false
  @property({ type: Boolean }) isRoom = false
  @property({ type: Number }) size = 34

  render() {
    const bg = AVATAR_PALETTE[hashString(this.seed || this.label || "x") % AVATAR_PALETTE.length]
    return html`
      <div
        class="avatar ${this.isRoom ? "room" : ""}"
        style="--avatar-size: ${this.size}px; background: ${this.src ? "var(--surface-2)" : bg};"
      >
        ${this.src ? html`<img src=${this.src} alt=${this.label} />` : html`<span>${this.isRoom ? "#" : getInitials(this.label)}</span>`}
      </div>
      ${this.showPresence ? html`<span class="presence-dot" data-presence=${this.presence || "offline"}></span>` : nothing}
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "avatar-badge": AvatarBadge
  }
}
