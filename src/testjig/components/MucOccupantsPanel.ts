import { css, html, LitElement, nothing } from "lit"
import { customElement, property, state } from "lit/decorators.js"
import type { Bookmark, MucOccupant, MucRoomState, MucSelfPingResult } from "../../lib/index"
import "./AvatarBadge"

@customElement("muc-occupants-panel")
export class MucOccupantsPanel extends LitElement {
  static styles = css`
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      padding: 0.85rem;
      gap: 1rem;
      font-size: 0.84rem;
    }

    .section {
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
    }

    .section-title {
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .room-jid {
      font-family: var(--font-mono);
      font-size: 0.76rem;
      color: var(--text-secondary);
      word-break: break-all;
    }

    .subject-box {
      padding: 0.5rem 0.65rem;
      border-radius: var(--radius-sm);
      background: var(--surface-2);
      color: var(--text-primary);
      font-size: 0.82rem;
      line-height: 1.4;
    }

    .inline-form {
      display: flex;
      gap: 0.35rem;
    }

    input {
      flex: 1;
      min-width: 0;
      padding: 0.38rem 0.55rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-0);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.8rem;
      outline: none;
    }

    input:focus {
      border-color: var(--accent);
    }

    button {
      padding: 0.38rem 0.65rem;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 0.78rem;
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

    button.danger {
      background: var(--danger-soft);
      border-color: transparent;
      color: var(--danger);
    }

    button.danger:hover {
      border-color: var(--danger);
    }

    .bookmark-row {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      padding: 0.55rem 0.65rem;
      border-radius: var(--radius-md);
      background: var(--surface-2);
    }

    .bookmark-actions {
      display: flex;
      gap: 0.4rem;
      align-items: center;
      justify-content: space-between;
    }

    .checkbox-label {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      font-size: 0.78rem;
      color: var(--text-secondary);
      cursor: pointer;
    }

    .occupants-list {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }

    .occupant {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.32rem 0.45rem;
      border-radius: var(--radius-sm);
    }

    .occupant:hover {
      background: var(--surface-2);
    }

    .occ-info {
      flex: 1;
      min-width: 0;
    }

    .occ-nick {
      font-weight: 500;
      font-size: 0.83rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      display: flex;
      align-items: center;
      gap: 0.3rem;
    }

    .occ-meta {
      font-size: 0.7rem;
      color: var(--text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .role-pill {
      font-size: 0.62rem;
      font-weight: 700;
      text-transform: uppercase;
      padding: 1px 5px;
      border-radius: var(--radius-pill);
      background: var(--surface-3);
      color: var(--text-secondary);
    }

    .role-pill.owner,
    .role-pill.admin,
    .role-pill.moderator {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .footer-actions {
      margin-top: auto;
      padding-top: 0.5rem;
      border-top: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
  `

  @property({ attribute: false }) room?: MucRoomState
  @property({ attribute: false }) bookmark?: Bookmark
  @property({ attribute: false }) lastSelfPing?: MucSelfPingResult
  @property({ type: String }) roomJid = ""

  @state() private subjectDraft = ""
  @state() private editingSubject = false
  @state() private nickDraft = ""
  @state() private inviteJid = ""
  @state() private directInvite = true
  @state() private autoRejoinSelfPing = true

  private emit(name: string, detail?: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }))
  }

  private renderOccupant(occ: MucOccupant) {
    const badge = occ.affiliation !== "none" ? occ.affiliation : occ.role !== "participant" ? occ.role : ""
    return html`
      <div class="occupant" title=${occ.realJid || occ.occupantJid}>
        <avatar-badge
          .label=${occ.nick}
          .seed=${occ.occupantJid}
          .presence=${occ.show ?? "available"}
          .showPresence=${true}
          .size=${28}
        ></avatar-badge>
        <div class="occ-info">
          <div class="occ-nick">
            <span>${occ.nick}${occ.isSelf ? " (you)" : ""}</span>
            ${badge ? html`<span class="role-pill ${badge}">${badge}</span>` : nothing}
          </div>
          ${
            occ.status || occ.realJid || occ.occupantId
              ? html`<div class="occ-meta">
                  ${[occ.status || occ.realJid, occ.occupantId ? `occ:${occ.occupantId.slice(0, 8)}` : ""].filter(Boolean).join(" · ")}
                </div>`
              : nothing
          }
        </div>
      </div>
    `
  }

  render() {
    const occupants = this.room ? Array.from(this.room.occupants.values()) : []
    occupants.sort((a, b) => a.nick.localeCompare(b.nick))

    return html`
      <div class="section">
        <div class="section-title">
          <span>Room Details</span>
          ${this.room?.supportsOccupantId ? html`<span class="role-pill moderator" title="XEP-0421 Occupant IDs">XEP-0421</span>` : nothing}
        </div>
        <div class="room-jid">${this.roomJid}</div>
        ${
          this.editingSubject
            ? html`
                <form
                  class="inline-form"
                  @submit=${(e: SubmitEvent) => {
                    e.preventDefault()
                    this.emit("set-subject", { roomJid: this.roomJid, subject: this.subjectDraft })
                    this.editingSubject = false
                  }}
                >
                  <input
                    type="text"
                    placeholder="Room topic…"
                    .value=${this.subjectDraft}
                    @input=${(e: Event) => {
                      this.subjectDraft = (e.target as HTMLInputElement).value
                    }}
                  />
                  <button type="submit" class="primary">Save</button>
                </form>
              `
            : html`
                <div class="subject-box">${this.room?.subject || "No room subject set"}</div>
                ${
                  this.room?.joined
                    ? html`<button
                        @click=${() => {
                          this.subjectDraft = this.room?.subject ?? ""
                          this.editingSubject = true
                        }}
                      >
                        Edit Subject
                      </button>`
                    : nothing
                }
              `
        }
      </div>

      <div class="section">
        <div class="section-title">PEP Bookmark (XEP-0402)</div>
        <div class="bookmark-row">
          <div class="bookmark-actions">
            <span>${this.bookmark ? "Bookmarked" : "Not bookmarked"}</span>
            ${
              this.bookmark
                ? html`<button class="danger" @click=${() => this.emit("remove-bookmark", this.roomJid)}>Remove</button>`
                : html`<button
                    class="primary"
                    @click=${() =>
                      this.emit("save-bookmark", {
                        jid: this.roomJid,
                        name: this.roomJid.split("@")[0],
                        autojoin: true,
                        nick: this.room?.nick,
                      })}
                  >
                    Bookmark
                  </button>`
            }
          </div>
          ${
            this.bookmark
              ? html`
                  <label class="checkbox-label">
                    <input
                      type="checkbox"
                      .checked=${this.bookmark.autojoin}
                      @change=${(e: Event) =>
                        this.emit("save-bookmark", {
                          ...this.bookmark,
                          autojoin: (e.target as HTMLInputElement).checked,
                        })}
                    />
                    Auto-join on connect
                  </label>
                `
              : nothing
          }
        </div>
      </div>

      ${
        this.room?.joined
          ? html`
              <div class="section">
                <div class="section-title">Change Nickname</div>
                <form
                  class="inline-form"
                  @submit=${(e: SubmitEvent) => {
                    e.preventDefault()
                    const nick = this.nickDraft.trim()
                    if (!nick) return
                    this.emit("change-nick", { roomJid: this.roomJid, nick })
                    this.nickDraft = ""
                  }}
                >
                  <input
                    type="text"
                    placeholder=${this.room.nick}
                    .value=${this.nickDraft}
                    @input=${(e: Event) => {
                      this.nickDraft = (e.target as HTMLInputElement).value
                    }}
                  />
                  <button type="submit">Rename</button>
                </form>
              </div>

              <div class="section">
                <div class="section-title">Self-Ping (XEP-0410)</div>
                <div class="bookmark-row">
                  <div class="bookmark-actions">
                    <span>
                      ${
                        this.lastSelfPing
                          ? `${this.lastSelfPing.status}${this.lastSelfPing.rttMs !== undefined ? ` (${this.lastSelfPing.rttMs} ms)` : ""}${this.lastSelfPing.rejoined ? " · rejoined" : ""}`
                          : "Not checked"
                      }
                    </span>
                    <button
                      @click=${() =>
                        this.emit("muc-self-ping", {
                          roomJid: this.roomJid,
                          autoRejoin: this.autoRejoinSelfPing,
                        })}
                    >
                      Self-Ping
                    </button>
                  </div>
                  <label class="checkbox-label">
                    <input
                      type="checkbox"
                      .checked=${this.autoRejoinSelfPing}
                      @change=${(e: Event) => {
                        this.autoRejoinSelfPing = (e.target as HTMLInputElement).checked
                      }}
                    />
                    Auto-rejoin if not joined
                  </label>
                </div>
              </div>

              <div class="section">
                <div class="section-title">Invite User (${this.directInvite ? "XEP-0249 Direct" : "XEP-0045 Mediated"})</div>
                <form
                  class="inline-form"
                  @submit=${(e: SubmitEvent) => {
                    e.preventDefault()
                    const jid = this.inviteJid.trim()
                    if (!jid) return
                    this.emit("invite-user", { roomJid: this.roomJid, userJid: jid, direct: this.directInvite })
                    this.inviteJid = ""
                  }}
                >
                  <input
                    type="text"
                    placeholder="bob@ideal-fortnight.example"
                    .value=${this.inviteJid}
                    @input=${(e: Event) => {
                      this.inviteJid = (e.target as HTMLInputElement).value
                    }}
                  />
                  <button type="submit">Invite</button>
                </form>
                <label class="checkbox-label">
                  <input
                    type="checkbox"
                    .checked=${this.directInvite}
                    @change=${(e: Event) => {
                      this.directInvite = (e.target as HTMLInputElement).checked
                    }}
                  />
                  Direct invite (XEP-0249)
                </label>
              </div>
            `
          : nothing
      }

      <div class="section">
        <div class="section-title">
          <span>Occupants</span>
          <span>${occupants.length}</span>
        </div>
        <div class="occupants-list">
          ${
            occupants.length > 0
              ? occupants.map((occ) => this.renderOccupant(occ))
              : html`<div class="room-jid">Not joined or no occupants visible</div>`
          }
        </div>
      </div>

      <div class="footer-actions">
        ${
          this.room?.joined
            ? html`<button class="danger" @click=${() => this.emit("leave-room", this.roomJid)}>Leave Room</button>`
            : html`<button class="primary" @click=${() => this.emit("join-room-quick", this.roomJid)}>Join Room</button>`
        }
      </div>
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "muc-occupants-panel": MucOccupantsPanel
  }
}
