import { css, html, LitElement, nothing } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import type { ReactionChip } from "../messageStore"
import type { ChatMessageItem } from "../models"
import "./AvatarBadge"

const QUICK_EMOJIS = ["👍", "❤️", "😂", "🎉", "👀", "🔥"]
const IMAGE_URL_RE = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i

function isImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return IMAGE_URL_RE.test(parsed.pathname)
  } catch {
    return IMAGE_URL_RE.test(url)
  }
}

function filenameFromUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const seg = parsed.pathname.split("/").filter(Boolean).pop()
    return seg ? decodeURIComponent(seg) : url
  } catch {
    return url
  }
}

@customElement("chat-message")
export class ChatMessage extends LitElement {
  static styles = css`
    :host {
      display: block;
      padding: 2px 0;
    }

    :host([highlighted]) .bubble {
      box-shadow: 0 0 0 2px var(--accent), var(--shadow-sm);
    }

    .date-divider {
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0.9rem 0 0.5rem;
      font-size: 0.72rem;
      font-weight: 600;
      color: var(--text-muted);
      letter-spacing: 0.02em;
    }

    .date-divider span {
      padding: 0.15rem 0.65rem;
      border-radius: var(--radius-pill);
      background: var(--surface-2);
    }

    .row {
      display: flex;
      align-items: flex-end;
      gap: 0.5rem;
      position: relative;
    }

    .row.mine {
      flex-direction: row-reverse;
    }

    .avatar-spacer {
      width: 28px;
      flex-shrink: 0;
    }

    .content-col {
      display: flex;
      flex-direction: column;
      max-width: var(--chat-bubble-max-width);
      min-width: 0;
    }

    .row.mine .content-col {
      align-items: flex-end;
    }

    .author {
      font-size: 0.74rem;
      font-weight: 600;
      color: var(--text-secondary);
      margin: 0.35rem 0.25rem 0.15rem;
    }

    .bubble-wrap {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      max-width: 100%;
    }

    .row.mine .bubble-wrap {
      flex-direction: row-reverse;
    }

    .bubble {
      padding: 0.48rem 0.78rem;
      border-radius: var(--chat-bubble-radius);
      background: var(--chat-bubble-other);
      color: var(--chat-bubble-other-text);
      border: 1px solid var(--border-subtle);
      box-shadow: var(--shadow-sm);
      word-break: break-word;
      font-size: 0.9rem;
      line-height: 1.45;
      transition: box-shadow 0.2s ease;
      max-width: 100%;
    }

    .body {
      white-space: pre-wrap;
    }

    .row.mine .bubble {
      background: var(--chat-bubble-mine);
      color: var(--chat-bubble-mine-text);
      border-color: transparent;
      border-bottom-right-radius: 4px;
    }

    .row.other .bubble {
      border-bottom-left-radius: 4px;
    }

    .bubble.retracted {
      background: var(--surface-2);
      color: var(--text-muted);
      border: 1px dashed var(--border-strong);
      font-style: italic;
      box-shadow: none;
    }

    .reply-quote {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 0.32rem 0.55rem;
      margin-bottom: 0.38rem;
      border-left: 3px solid var(--accent);
      border-radius: 4px;
      background: light-dark(rgba(15, 23, 42, 0.05), rgba(255, 255, 255, 0.08));
      cursor: pointer;
      font-size: 0.78rem;
      max-width: 100%;
      overflow: hidden;
    }

    .row.mine .reply-quote {
      border-left-color: rgba(255, 255, 255, 0.75);
      background: rgba(255, 255, 255, 0.16);
      color: rgba(255, 255, 255, 0.92);
    }

    .reply-author {
      font-weight: 600;
      font-size: 0.72rem;
      opacity: 0.9;
    }

    .reply-snippet {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: 0.85;
    }

    .oob-image-link {
      display: block;
      margin-top: 0.35rem;
    }

    .oob-image {
      max-width: min(320px, 100%);
      max-height: 260px;
      border-radius: var(--radius-sm);
      display: block;
      object-fit: cover;
      border: 1px solid var(--border-subtle);
    }

    .oob-card {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      margin-top: 0.3rem;
      padding: 0.4rem 0.6rem;
      border-radius: var(--radius-sm);
      background: light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.08));
      color: inherit;
      text-decoration: none;
      font-size: 0.82rem;
      font-weight: 500;
    }

    .row.mine .oob-card {
      background: rgba(255, 255, 255, 0.18);
      color: #fff;
    }

    .oob-card:hover {
      text-decoration: underline;
    }

    .meta {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 0.35rem;
      margin-top: 0.22rem;
      font-size: 0.68rem;
      opacity: 0.72;
      flex-wrap: wrap;
    }

    .badge {
      padding: 0 4px;
      border-radius: 3px;
      background: rgba(127, 127, 127, 0.2);
      font-size: 0.64rem;
      font-family: var(--font-mono);
    }

    .receipt {
      font-weight: 700;
      letter-spacing: -0.1em;
    }

    .receipt.displayed {
      color: #7dd3fc;
      opacity: 1;
    }

    .actions {
      display: flex;
      align-items: center;
      gap: 2px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.12s ease;
      background: var(--surface-elevated);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-pill);
      padding: 2px 4px;
      box-shadow: var(--shadow-sm);
      flex-shrink: 0;
    }

    .row:hover .actions,
    .actions.open {
      opacity: 1;
      pointer-events: auto;
    }

    .action-btn {
      border: none;
      background: transparent;
      color: var(--text-secondary);
      cursor: pointer;
      width: 24px;
      height: 24px;
      border-radius: var(--radius-pill);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 0.78rem;
      padding: 0;
    }

    .action-btn:hover {
      background: var(--surface-2);
      color: var(--text-primary);
    }

    .action-btn.danger:hover {
      background: var(--danger-soft);
      color: var(--danger);
    }

    .emoji-picker {
      display: flex;
      gap: 2px;
      padding: 3px 5px;
      border-radius: var(--radius-pill);
      background: var(--surface-elevated);
      border: 1px solid var(--border-strong);
      box-shadow: var(--shadow-md);
      margin-top: 3px;
    }

    .emoji-btn {
      border: none;
      background: transparent;
      cursor: pointer;
      font-size: 0.95rem;
      width: 26px;
      height: 26px;
      border-radius: var(--radius-pill);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
    }

    .emoji-btn:hover {
      background: var(--surface-2);
      transform: scale(1.15);
    }

    .reactions-row {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 4px;
    }

    .reaction-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-subtle);
      background: var(--surface-1);
      color: var(--text-primary);
      font-size: 0.76rem;
      cursor: pointer;
      transition: border-color 0.12s ease, background 0.12s ease;
    }

    .reaction-chip:hover {
      background: var(--surface-2);
    }

    .reaction-chip.mine {
      border-color: var(--accent);
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
    }
  `

  @property({ attribute: false }) message!: ChatMessageItem
  @property({ type: String }) authorName = ""
  @property({ type: String }) avatarUrl = ""
  @property({ type: Boolean }) showAuthor = true
  @property({ type: String }) dateDivider = ""
  @property({ attribute: false }) replyTarget?: { author: string; snippet: string }
  @property({ attribute: false }) reactions: ReactionChip[] = []
  @property({ type: Boolean, reflect: true }) highlighted = false

  @state() private pickerOpen = false

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }))
  }

  private renderDeliveryReceipt() {
    if (!this.message.isFromMe || this.message.isGroupchat || !this.message.deliveryStatus) {
      return nothing
    }
    switch (this.message.deliveryStatus) {
      case "displayed":
      case "acknowledged":
        return html`<span class="receipt displayed" title="Read (XEP-0333)">✓✓</span>`
      case "delivered":
        return html`<span class="receipt" title="Delivered (XEP-0184/0333)">✓✓</span>`
      default:
        return html`<span class="receipt" title="Sent">✓</span>`
    }
  }

  private renderOob() {
    const oob = this.message.oob
    if (!oob || this.message.retracted) return nothing

    if (isImageUrl(oob.url)) {
      return html`
        <a class="oob-image-link" href=${oob.url} target="_blank" rel="noopener noreferrer">
          <img class="oob-image" src=${oob.url} alt=${oob.desc || filenameFromUrl(oob.url)} loading="lazy" />
        </a>
      `
    }
    return html`
      <a class="oob-card" href=${oob.url} target="_blank" rel="noopener noreferrer">
        <span>📎</span>
        <span>${oob.desc || filenameFromUrl(oob.url)}</span>
      </a>
    `
  }

  render() {
    const m = this.message
    if (!m) return nothing

    const timeStr = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(m.stamp)
    const showBody = !m.retracted && m.body && (!m.oob || m.body.trim() !== m.oob.url.trim())

    return html`
      ${this.dateDivider ? html`<div class="date-divider"><span>${this.dateDivider}</span></div>` : nothing}
      <div class="row ${m.isFromMe ? "mine" : "other"}">
        ${
          !m.isFromMe
            ? this.showAuthor
              ? html`<avatar-badge .label=${this.authorName || m.from} .seed=${m.from} .src=${this.avatarUrl} .size=${28}></avatar-badge>`
              : html`<div class="avatar-spacer"></div>`
            : nothing
        }

        <div class="content-col">
          ${this.showAuthor && !m.isFromMe ? html`<div class="author" title=${m.from}>${this.authorName || m.from}</div>` : nothing}

          <div class="bubble-wrap">
            <div class="bubble ${m.retracted ? "retracted" : ""}">
              ${
                !m.retracted && m.replyTo
                  ? html`
                      <div class="reply-quote" @click=${() => this.emit("jump-to-message", m.replyTo?.id)}>
                        <span class="reply-author">${this.replyTarget?.author ?? "Quoted message"}</span>
                        <span class="reply-snippet">${this.replyTarget?.snippet ?? `ID: ${m.replyTo.id}`}</span>
                      </div>
                    `
                  : nothing
              }
              ${m.retracted ? html`<span>This message was retracted</span>` : nothing}
              ${showBody ? html`<div class="body">${m.body}</div>` : nothing}
              ${this.renderOob()}
              <div class="meta">
                ${m.edited && !m.retracted ? html`<span>(edited)</span>` : nothing}
                ${m.fromCarbon ? html`<span class="badge" title="Received via XEP-0280 Message Carbons">carbon</span>` : nothing}
                ${m.isPrivate ? html`<span class="badge" title="XEP-0280 Private">private</span>` : nothing}
                ${m.hints?.map((h) => html`<span class="badge" title="XEP-0334 Hint">${h}</span>`)}
                <span title=${m.stamp.toISOString()}>${timeStr}</span>
                ${this.renderDeliveryReceipt()}
              </div>
            </div>

            ${
              !m.retracted
                ? html`
                    <div class="actions ${this.pickerOpen ? "open" : ""}">
                      <button
                        class="action-btn"
                        title="React (XEP-0444)"
                        @click=${() => {
                          this.pickerOpen = !this.pickerOpen
                        }}
                      >
                        ☺
                      </button>
                      <button class="action-btn" title="Reply (XEP-0461)" @click=${() => this.emit("reply-message", m)}>↩</button>
                      ${
                        m.isFromMe
                          ? html`
                              <button class="action-btn" title="Edit (XEP-0308)" @click=${() => this.emit("edit-message", m)}>✎</button>
                              <button class="action-btn danger" title="Retract (XEP-0424)" @click=${() => this.emit("retract-message", m)}>
                                🗑
                              </button>
                            `
                          : nothing
                      }
                      ${
                        m.rawXml
                          ? html`<button class="action-btn" title="Inspect XML" @click=${() => this.emit("inspect-message", m)}>
                              &lt;&gt;
                            </button>`
                          : nothing
                      }
                    </div>
                  `
                : nothing
            }
          </div>

          ${
            this.pickerOpen
              ? html`
                  <div class="emoji-picker">
                    ${QUICK_EMOJIS.map(
                      (emoji) => html`
                        <button
                          class="emoji-btn"
                          @click=${() => {
                            this.pickerOpen = false
                            this.emit("toggle-reaction", { message: m, emoji })
                          }}
                        >
                          ${emoji}
                        </button>
                      `
                    )}
                  </div>
                `
              : nothing
          }

          ${
            this.reactions.length > 0 && !m.retracted
              ? html`
                  <div class="reactions-row">
                    ${this.reactions.map(
                      (chip) => html`
                        <button
                          class="reaction-chip ${chip.reactedByMe ? "mine" : ""}"
                          title=${chip.senders.join(", ")}
                          @click=${() => this.emit("toggle-reaction", { message: m, emoji: chip.emoji })}
                        >
                          <span>${chip.emoji}</span>
                          <span>${chip.count}</span>
                        </button>
                      `
                    )}
                  </div>
                `
              : nothing
          }
        </div>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "chat-message": ChatMessage
  }
}
