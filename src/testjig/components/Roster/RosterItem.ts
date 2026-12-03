import { css, html, LitElement } from "lit"
import { customElement, property } from "lit/decorators.js"

@customElement("roster-item")
export class RosterItem extends LitElement {
  @property({ type: String }) name = ""
  @property({ type: String }) status = ""
  @property({ type: String }) presence = ""

  @property({ type: Boolean, attribute: true }) selected = false

  static styles = css`
        :host {
            display: grid;
            grid-template-columns: 20px 1fr;
            padding: 8px;

        }
        :host([selected]) {
          background-color:oklch(from var(--background-color)  calc(l - 0.2) c h);
          .name {
            font-weight: bold;
        }
        }
        
        .status {
            color: var(--active-text-color);
        }
    `

  private presenceIcon() {
    switch (this.presence) {
      case "chat":
      case "available":
        return "🟢"
      case "away":
        return "🟡"
      case "xa":
        return "🟠"
      case "dnd":
        return "⛔️"
      default:
        return "⚪️"
    }
  }

  render() {
    return html`
            <div class="presence" title=${this.status || this.presence || "offline"}>${this.presenceIcon()}</div>
            <div class="name">${this.name}</div>
        `
  }
}
