import { css, html, LitElement, nothing, type TemplateResult } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import {
  type EncryptedFileSource,
  type FileSharingAttachment,
  parseMessageStyling,
  type StylingBlock,
  type StylingSpan,
} from "../../lib/index"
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

    .body p {
      margin: 0;
    }

    .body blockquote {
      margin: 0.25rem 0;
      padding: 0.2rem 0.55rem;
      border-left: 3px solid var(--accent);
      background: var(--chat-bubble-quote-bg);
      border-radius: 3px;
      opacity: 0.92;
    }

    .row.mine .body blockquote {
      border-left-color: var(--chat-bubble-mine-border);
      background: var(--chat-bubble-mine-surface);
    }

    .body pre {
      margin: 0.3rem 0;
      padding: 0.45rem 0.6rem;
      border-radius: var(--radius-sm);
      background: var(--surface-0);
      color: var(--text-primary);
      font-family: var(--font-mono);
      font-size: 0.8rem;
      overflow-x: auto;
      white-space: pre;
    }

    .body code {
      padding: 0.08rem 0.3rem;
      border-radius: 4px;
      background: var(--chat-badge-bg);
      font-family: var(--font-mono);
      font-size: 0.82em;
    }

    .sfs-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-top: 0.35rem;
      padding: 0.42rem 0.62rem;
      border-radius: var(--radius-sm);
      background: var(--chat-bubble-quote-bg);
      font-size: 0.8rem;
    }

    .row.mine .sfs-card {
      background: var(--chat-bubble-mine-surface);
      color: var(--chat-bubble-mine-text);
    }

    .sfs-meta {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .sfs-name {
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .sfs-sub {
      font-size: 0.7rem;
      opacity: 0.78;
      font-family: var(--font-mono);
    }

    .sfs-btn {
      border: 1px solid var(--border-strong);
      background: var(--surface-1);
      color: var(--text-primary);
      border-radius: var(--radius-sm);
      padding: 0.25rem 0.5rem;
      font-size: 0.74rem;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
      text-decoration: none;
    }

    .sfs-btn:hover {
      background: var(--surface-2);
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
      background: var(--chat-bubble-quote-bg);
      cursor: pointer;
      font-size: 0.78rem;
      max-width: 100%;
      overflow: hidden;
    }

    .row.mine .reply-quote {
      border-left-color: var(--chat-bubble-mine-border);
      background: var(--chat-bubble-mine-surface);
      color: var(--chat-bubble-mine-muted);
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
      background: var(--chat-bubble-quote-bg);
      color: inherit;
      text-decoration: none;
      font-size: 0.82rem;
      font-weight: 500;
    }

    .row.mine .oob-card {
      background: var(--chat-bubble-mine-surface);
      color: var(--chat-bubble-mine-text);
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
      background: var(--chat-badge-bg);
      font-size: 0.64rem;
      font-family: var(--font-mono);
    }

    .receipt {
      font-weight: 700;
      letter-spacing: -0.1em;
    }

    .receipt.displayed {
      color: var(--receipt-displayed);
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
  @property({ type: Boolean }) canModerate = false
  @property({ type: Boolean, reflect: true }) highlighted = false

  @state() private pickerOpen = false

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }))
  }

  private renderStyledSpans(spans: StylingSpan[]): TemplateResult[] {
    return spans.map((span) => {
      switch (span.type) {
        case "strong":
          return html`<strong>${this.renderStyledSpans(span.children)}</strong>`
        case "emphasis":
          return html`<em>${this.renderStyledSpans(span.children)}</em>`
        case "strike":
          return html`<del>${this.renderStyledSpans(span.children)}</del>`
        case "pre":
          return html`<code>${span.text}</code>`
        default:
          return html`${span.text}`
      }
    })
  }

  private renderStyledBlocks(blocks: StylingBlock[]): TemplateResult[] {
    return blocks.map((block) => {
      if (block.type === "preformatted") {
        return html`<pre title=${block.info ? `Language: ${block.info}` : "Preformatted (XEP-0393)"}>${block.text}</pre>`
      }
      if (block.type === "quote") {
        return html`<blockquote>${this.renderStyledBlocks(block.blocks)}</blockquote>`
      }
      return html`<p>${this.renderStyledSpans(block.spans)}</p>`
    })
  }

  private renderSfsAttachments() {
    const attachments = this.message.attachments
    if (!attachments || attachments.length === 0 || this.message.retracted) return nothing

    return attachments.map((att: FileSharingAttachment) => {
      const name = att.file.name || (att.urls[0] ? filenameFromUrl(att.urls[0]) : "Attachment")
      const sizeStr = att.file.size !== undefined ? `${(att.file.size / 1024).toFixed(1)} KB` : ""
      const dims = att.file.width && att.file.height ? `${att.file.width}×${att.file.height}` : ""
      const subParts = [att.file.mediaType, sizeStr, dims].filter(Boolean).join(" · ")
      const encrypted: EncryptedFileSource | undefined = att.encryptedSources[0]

      if (encrypted) {
        return html`
          <div class="sfs-card" title="Encrypted Stateless File Sharing (XEP-0448)">
            <div class="sfs-meta">
              <span class="sfs-name">🔒 ${name}</span>
              <span class="sfs-sub">${subParts || "ESFS encrypted"}</span>
            </div>
            <button
              class="sfs-btn"
              @click=${() => this.emit("decrypt-esfs-attachment", { attachment: att, source: encrypted })}
            >
              Decrypt
            </button>
          </div>
        `
      }

      const url = att.urls[0]
      if (url && (att.file.mediaType?.startsWith("image/") || isImageUrl(url))) {
        return html`
          <a class="oob-image-link" href=${url} target="_blank" rel="noopener noreferrer" title=${`${name} (${subParts})`}>
            <img class="oob-image" src=${url} alt=${att.file.desc || name} loading="lazy" />
          </a>
        `
      }

      return html`
        <div class="sfs-card" title="Stateless File Sharing (XEP-0446 / 0447)">
          <div class="sfs-meta">
            <span class="sfs-name">📎 ${name}</span>
            <span class="sfs-sub">${subParts || "XEP-0447 attachment"}</span>
          </div>
          ${url ? html`<a class="sfs-btn" href=${url} target="_blank" rel="noopener noreferrer">Open</a>` : nothing}
        </div>
      `
    })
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
    const hasSfs = Boolean(m.attachments && m.attachments.length > 0)
    const sfsUrls = new Set((m.attachments ?? []).flatMap((a) => [...a.urls, ...a.encryptedSources.flatMap((e) => e.urls)]))
    const bodyIsRedundantUrl = Boolean(m.oob && m.body.trim() === m.oob.url.trim()) || (hasSfs && sfsUrls.has(m.body.trim()))
    const showBody = !m.retracted && Boolean(m.body) && !bodyIsRedundantUrl
    const retractedLabel = m.moderatedBy
      ? `Moderated by ${m.moderatedBy}${m.moderationReason ? ` — ${m.moderationReason}` : ""}`
      : "This message was retracted"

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
              ${m.retracted ? html`<span>${retractedLabel}</span>` : nothing}
              ${
                showBody
                  ? m.unstyled
                    ? html`<div class="body">${m.body}</div>`
                    : html`<div class="body">${this.renderStyledBlocks(parseMessageStyling(m.body))}</div>`
                  : nothing
              }
              ${hasSfs ? this.renderSfsAttachments() : this.renderOob()}
              <div class="meta">
                ${m.edited && !m.retracted ? html`<span>(edited)</span>` : nothing}
                ${m.occupantId ? html`<span class="badge" title=${`XEP-0421 Occupant ID: ${m.occupantId}`}>occ:${m.occupantId.slice(0, 6)}</span>` : nothing}
                ${m.unstyled ? html`<span class="badge" title="XEP-0393 Unstyled">unstyled</span>` : nothing}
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
                        this.canModerate && m.isGroupchat && m.stanzaId
                          ? html`
                              <button
                                class="action-btn danger"
                                title="Moderate / retract message as moderator (XEP-0425)"
                                @click=${() => this.emit("moderate-message", m)}
                              >
                                🛡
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
