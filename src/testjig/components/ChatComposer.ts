import { css, html, LitElement, nothing } from "lit"
import { customElement, property, query, state } from "lit/decorators.js"
import type { ChatState } from "../../lib/index"
import type { ChatMessageItem, ComposerOptions } from "../models"

@customElement("chat-composer")
export class ChatComposer extends LitElement {
  static styles = css`
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    :host {
      display: block;
      border-top: 1px solid var(--border-subtle);
      background: var(--surface-1);
      padding: 0.65rem 0.9rem;
    }

    :host([dragging]) {
      background: var(--accent-soft);
      border-top-color: var(--accent);
    }

    .context-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.4rem 0.65rem;
      margin-bottom: 0.5rem;
      border-radius: var(--radius-sm);
      background: var(--surface-2);
      border-left: 3px solid var(--accent);
      font-size: 0.8rem;
    }

    .context-banner.edit {
      border-left-color: var(--warning);
    }

    .context-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--text-secondary);
    }

    .context-text strong {
      color: var(--text-primary);
    }

    .options-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem;
      align-items: center;
      padding: 0.4rem 0.65rem;
      margin-bottom: 0.5rem;
      border-radius: var(--radius-sm);
      background: var(--surface-2);
      font-size: 0.76rem;
      color: var(--text-secondary);
    }

    .options-bar label {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      cursor: pointer;
    }

    .composer-row {
      display: flex;
      align-items: flex-end;
      gap: 0.45rem;
    }

    textarea {
      flex: 1;
      resize: none;
      min-height: 38px;
      max-height: 140px;
      padding: 0.52rem 0.75rem;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-strong);
      background: var(--surface-0);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.9rem;
      line-height: 1.4;
      outline: none;
    }

    textarea:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-soft);
    }

    .icon-btn {
      width: 36px;
      height: 36px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
      background: var(--surface-2);
      color: var(--text-secondary);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 0.95rem;
      flex-shrink: 0;
    }

    .icon-btn:hover:not(:disabled) {
      background: var(--surface-3);
      color: var(--text-primary);
    }

    .icon-btn.active {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
    }

    .icon-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .send-btn {
      height: 36px;
      padding: 0 1rem;
      border-radius: var(--radius-md);
      border: none;
      background: var(--accent);
      color: var(--accent-text);
      font-family: inherit;
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
    }

    .send-btn:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    .send-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .close-btn {
      border: none;
      background: transparent;
      color: var(--text-secondary);
      cursor: pointer;
      font-size: 0.95rem;
      padding: 2px 6px;
      border-radius: var(--radius-sm);
    }

    .close-btn:hover {
      background: var(--surface-3);
      color: var(--text-primary);
    }

    .upload-status {
      font-size: 0.76rem;
      color: var(--accent);
      margin-bottom: 0.4rem;
    }

    .hidden-file {
      display: none;
    }
  `

  @property({ type: Boolean }) disabled = false
  @property({ type: Boolean }) isGroupchat = false
  @property({ type: Boolean }) uploading = false
  @property({ type: String }) placeholder = "Write a message… (Enter to send, Shift+Enter for newline)"
  @property({ attribute: false }) replyingTo?: ChatMessageItem
  @property({ attribute: false }) editingMessage?: ChatMessageItem

  @state() private text = ""
  @state() private showOptions = false
  @state() private options: ComposerOptions = {
    noStore: false,
    noCopy: false,
    privateCarbon: false,
    unstyled: false,
    encryptFile: false,
  }
  @property({ type: Boolean, reflect: true }) dragging = false

  @query("textarea") private textareaEl?: HTMLTextAreaElement
  @query("#file-input") private fileInputEl?: HTMLInputElement

  private isComposing = false
  private pauseTimer?: ReturnType<typeof setTimeout>

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("editingMessage")) {
      if (this.editingMessage) {
        this.text = this.editingMessage.body
      } else if (changed.get("editingMessage")) {
        this.text = ""
      }
    }
  }

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has("editingMessage")) {
      if (this.editingMessage) {
        this.resizeTextarea()
        this.textareaEl?.focus()
      } else if (changed.get("editingMessage")) {
        this.resizeTextarea()
      }
    }
    if (changed.has("replyingTo") && this.replyingTo) {
      this.textareaEl?.focus()
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    if (this.pauseTimer) {
      clearTimeout(this.pauseTimer)
    }
  }

  private resizeTextarea() {
    const el = this.textareaEl
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }

  private emitChatState(state: ChatState) {
    this.dispatchEvent(new CustomEvent<ChatState>("chat-state", { detail: state, bubbles: true, composed: true }))
  }

  private handleInput(e: Event) {
    this.text = (e.target as HTMLTextAreaElement).value
    this.resizeTextarea()

    if (this.text.trim().length > 0) {
      if (!this.isComposing) {
        this.isComposing = true
        this.emitChatState("composing")
      }
      if (this.pauseTimer) clearTimeout(this.pauseTimer)
      this.pauseTimer = setTimeout(() => {
        if (this.isComposing) {
          this.isComposing = false
          this.emitChatState("paused")
        }
      }, 3000)
    } else if (this.isComposing) {
      this.isComposing = false
      if (this.pauseTimer) clearTimeout(this.pauseTimer)
      this.emitChatState("active")
    }
  }

  private handleKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      this.submit()
    } else if (e.key === "Escape") {
      if (this.editingMessage) {
        this.dispatchEvent(new CustomEvent("cancel-edit", { bubbles: true, composed: true }))
      } else if (this.replyingTo) {
        this.dispatchEvent(new CustomEvent("cancel-reply", { bubbles: true, composed: true }))
      }
    }
  }

  private submit() {
    const body = this.text.trim()
    if (!body || this.disabled) return

    if (this.pauseTimer) clearTimeout(this.pauseTimer)
    this.isComposing = false

    this.dispatchEvent(
      new CustomEvent("send-message", {
        detail: {
          body,
          options: { ...this.options },
        },
        bubbles: true,
        composed: true,
      })
    )
    this.text = ""
    void this.updateComplete.then(() => this.resizeTextarea())
  }

  private emitUpload(file: File) {
    this.dispatchEvent(
      new CustomEvent<{ file: File; encrypt: boolean }>("upload-file", {
        detail: { file, encrypt: this.options.encryptFile },
        bubbles: true,
        composed: true,
      })
    )
  }

  private handleFileChange(e: Event) {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    if (file) {
      this.emitUpload(file)
      input.value = ""
    }
  }

  private handlePaste(e: ClipboardEvent) {
    const file = Array.from(e.clipboardData?.files ?? [])[0]
    if (file && !this.disabled && !this.uploading) {
      e.preventDefault()
      this.emitUpload(file)
    }
  }

  private handleDragOver(e: DragEvent) {
    e.preventDefault()
    if (!this.disabled) {
      this.dragging = true
    }
  }

  private handleDragLeave() {
    this.dragging = false
  }

  private handleDrop(e: DragEvent) {
    e.preventDefault()
    this.dragging = false
    const file = e.dataTransfer?.files?.[0]
    if (file && !this.disabled && !this.uploading) {
      this.emitUpload(file)
    }
  }

  render() {
    const hasCustomOptions =
      this.options.noStore || this.options.noCopy || this.options.privateCarbon || this.options.unstyled || this.options.encryptFile

    return html`
      <div
        @dragover=${this.handleDragOver}
        @dragleave=${this.handleDragLeave}
        @drop=${this.handleDrop}
      >
        ${
          this.editingMessage
            ? html`
                <div class="context-banner edit">
                  <div class="context-text">
                    <strong>Editing message (XEP-0308):</strong> ${this.editingMessage.body}
                  </div>
                  <button
                    class="close-btn"
                    title="Cancel edit"
                    @click=${() => this.dispatchEvent(new CustomEvent("cancel-edit", { bubbles: true, composed: true }))}
                  >
                    ✕
                  </button>
                </div>
              `
            : this.replyingTo
              ? html`
                  <div class="context-banner">
                    <div class="context-text">
                      <strong>Replying to ${this.replyingTo.authorLabel ?? this.replyingTo.from}:</strong> ${this.replyingTo.body}
                    </div>
                    <button
                      class="close-btn"
                      title="Cancel reply"
                      @click=${() => this.dispatchEvent(new CustomEvent("cancel-reply", { bubbles: true, composed: true }))}
                    >
                      ✕
                    </button>
                  </div>
                `
              : nothing
        }

        ${this.uploading ? html`<div class="upload-status">Uploading file via XEP-0363 HTTP File Upload…</div>` : nothing}

        ${
          this.showOptions
            ? html`
                <div class="options-bar">
                  <strong>Stanza Flags:</strong>
                  <label title="Attach XEP-0334 <no-store/>">
                    <input
                      type="checkbox"
                      .checked=${this.options.noStore}
                      @change=${(e: Event) => {
                        this.options = { ...this.options, noStore: (e.target as HTMLInputElement).checked }
                      }}
                    />
                    no-store
                  </label>
                  <label title="Attach XEP-0334 <no-copy/>">
                    <input
                      type="checkbox"
                      .checked=${this.options.noCopy}
                      @change=${(e: Event) => {
                        this.options = { ...this.options, noCopy: (e.target as HTMLInputElement).checked }
                      }}
                    />
                    no-copy
                  </label>
                  <label title="Attach XEP-0393 <unstyled/> to disable formatting">
                    <input
                      type="checkbox"
                      .checked=${this.options.unstyled}
                      @change=${(e: Event) => {
                        this.options = { ...this.options, unstyled: (e.target as HTMLInputElement).checked }
                      }}
                    />
                    unstyled (XEP-0393)
                  </label>
                  <label title="Encrypt uploaded files with AES-256-GCM (XEP-0448 ESFS)">
                    <input
                      type="checkbox"
                      .checked=${this.options.encryptFile}
                      @change=${(e: Event) => {
                        this.options = { ...this.options, encryptFile: (e.target as HTMLInputElement).checked }
                      }}
                    />
                    🔒 encrypt upload (ESFS)
                  </label>
                  ${
                    !this.isGroupchat
                      ? html`
                          <label title="Attach XEP-0280 <private/>">
                            <input
                              type="checkbox"
                              .checked=${this.options.privateCarbon}
                              @change=${(e: Event) => {
                                this.options = { ...this.options, privateCarbon: (e.target as HTMLInputElement).checked }
                              }}
                            />
                            private (no carbon)
                          </label>
                        `
                      : nothing
                  }
                </div>
              `
            : nothing
        }

        <div class="composer-row">
          <input id="file-input" class="hidden-file" type="file" @change=${this.handleFileChange} />
          <button
            type="button"
            class="icon-btn"
            title="Upload file (XEP-0363 HTTP Upload) — or drag & drop / paste"
            ?disabled=${this.disabled || this.uploading || Boolean(this.editingMessage)}
            @click=${() => this.fileInputEl?.click()}
          >
            📎
          </button>
          <button
            type="button"
            class="icon-btn ${this.showOptions || hasCustomOptions ? "active" : ""}"
            title="Message hints & flags (XEP-0334 / XEP-0280)"
            ?disabled=${this.disabled}
            @click=${() => {
              this.showOptions = !this.showOptions
            }}
          >
            ⚙
          </button>
          <textarea
            rows="1"
            ?disabled=${this.disabled}
            placeholder=${this.placeholder}
            .value=${this.text}
            @input=${this.handleInput}
            @keydown=${this.handleKeydown}
            @paste=${this.handlePaste}
          ></textarea>
          <button
            type="button"
            class="send-btn"
            ?disabled=${this.disabled || !this.text.trim()}
            @click=${this.submit}
          >
            ${this.editingMessage ? "Save" : "Send"}
          </button>
        </div>
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "chat-composer": ChatComposer
  }
}
