import { css, html, LitElement, nothing } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import type { AuthProfile } from "../models"

const LOCAL_DEV_URL = "wss://ideal-fortnight.example:5443/ws"

@customElement("auth-form")
export class AuthForm extends LitElement {
  static styles = css`
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    :host {
      display: block;
      width: min(420px, 88vw);
      color: var(--text-primary);
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 1rem;
    }

    h2 {
      margin: 0;
      font-size: 1.05rem;
      font-weight: 600;
    }

    .subtitle {
      margin: 0.25rem 0 0;
      font-size: 0.82rem;
      color: var(--text-secondary);
    }

    form {
      display: flex;
      flex-direction: column;
      gap: 0.85rem;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
    }

    label {
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .input-row {
      display: flex;
      gap: 0.4rem;
    }

    input {
      width: 100%;
      padding: 0.55rem 0.75rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-0);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.9rem;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-soft);
    }

    input.mono {
      font-family: var(--font-mono);
      font-size: 0.84rem;
    }

    .preset-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      align-items: center;
    }

    .chip-btn {
      font-size: 0.75rem;
      padding: 0.25rem 0.55rem;
      border-radius: var(--radius-pill);
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text-secondary);
      cursor: pointer;
      font-family: inherit;
    }

    .chip-btn:hover {
      color: var(--text-primary);
      border-color: var(--accent);
    }

    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 0.5rem;
    }

    button {
      padding: 0.5rem 0.95rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.85rem;
      font-weight: 500;
      cursor: pointer;
    }

    button:hover {
      background: var(--surface-3);
    }

    button.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-text);
    }

    button.primary:hover {
      background: var(--accent-hover);
    }

    .toggle-btn {
      flex-shrink: 0;
      padding: 0.45rem 0.65rem;
      font-size: 0.78rem;
    }
  `

  @property({ attribute: false }) data?: Partial<AuthProfile>
  @property({ attribute: false }) savedProfiles: AuthProfile[] = []

  @state() private url = ""
  @state() private user = ""
  @state() private password = ""
  @state() private resource = ""
  @state() private showPassword = false

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("data") && this.data) {
      this.url = this.data.url ?? ""
      this.user = this.data.user ?? ""
      this.password = this.data.password ?? ""
      this.resource = this.data.resource ?? ""
    }
  }

  private applyPreset(url: string, user?: string) {
    this.url = url
    if (user) {
      this.user = user
    }
  }

  private applyProfile(profile: AuthProfile) {
    this.url = profile.url
    this.user = profile.user
    this.password = profile.password
    this.resource = profile.resource ?? ""
  }

  private handleSubmit(e: SubmitEvent) {
    e.preventDefault()
    e.stopPropagation()
    const detail: AuthProfile = {
      url: this.url.trim(),
      user: this.user.trim(),
      password: this.password,
      resource: this.resource.trim() || undefined,
    }
    this.dispatchEvent(new CustomEvent<AuthProfile>("auth-submit", { detail, bubbles: true, composed: true }))
  }

  private handleCancel() {
    this.dispatchEvent(new CustomEvent("auth-cancel", { bubbles: true, composed: true }))
  }

  render() {
    return html`
      <div class="header">
        <div>
          <h2>XMPP Connection</h2>
          <p class="subtitle">Connect to a WebSocket (RFC 7395) XMPP server</p>
        </div>
      </div>

      ${
        this.savedProfiles.length > 0
          ? html`<div class="field" style="margin-bottom: 0.85rem;">
              <label>Recent Accounts</label>
              <div class="preset-row">
                ${this.savedProfiles.map(
                  (p) => html`<button type="button" class="chip-btn" @click=${() => this.applyProfile(p)}>${p.user}</button>`
                )}
              </div>
            </div>`
          : nothing
      }

      <form @submit=${this.handleSubmit}>
        <div class="field">
          <label for="xmpp-url">WebSocket URL (optional — XEP-0156 auto-discovery)</label>
          <input
            id="xmpp-url"
            class="mono"
            type="url"
            placeholder=${LOCAL_DEV_URL}
            .value=${this.url}
            @input=${(e: Event) => {
              this.url = (e.target as HTMLInputElement).value
            }}
          />
          <div class="preset-row">
            <button type="button" class="chip-btn" @click=${() => this.applyPreset(LOCAL_DEV_URL)}>
              Use local ejabberd (${LOCAL_DEV_URL})
            </button>
          </div>
        </div>

        <div class="field">
          <label for="xmpp-user">JID (or domain for SASL ANONYMOUS)</label>
          <input
            id="xmpp-user"
            class="mono"
            type="text"
            required
            placeholder="alice@ideal-fortnight.example"
            .value=${this.user}
            @input=${(e: Event) => {
              this.user = (e.target as HTMLInputElement).value
            }}
          />
        </div>

        <div class="field">
          <label for="xmpp-password">Password (leave blank for SASL ANONYMOUS)</label>
          <div class="input-row">
            <input
              id="xmpp-password"
              type=${this.showPassword ? "text" : "password"}
              placeholder="Password"
              .value=${this.password}
              @input=${(e: Event) => {
                this.password = (e.target as HTMLInputElement).value
              }}
            />
            <button
              type="button"
              class="toggle-btn"
              @click=${() => {
                this.showPassword = !this.showPassword
              }}
            >
              ${this.showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        <div class="field">
          <label for="xmpp-resource">Resource (optional)</label>
          <input
            id="xmpp-resource"
            class="mono"
            type="text"
            placeholder="testjig"
            .value=${this.resource}
            @input=${(e: Event) => {
              this.resource = (e.target as HTMLInputElement).value
            }}
          />
        </div>

        <div class="actions">
          <button type="button" @click=${this.handleCancel}>Cancel</button>
          <button type="submit" class="primary">Save & Connect</button>
        </div>
      </form>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "auth-form": AuthForm
  }
}
