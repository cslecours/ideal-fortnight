import { css, html, LitElement, nothing } from "lit"
import { customElement, property } from "lit/decorators.js"

@customElement("app-layout")
export class AppLayout extends LitElement {
  static styles = css`
    :host {
      display: grid;
      grid-template-columns: 290px minmax(0, 1fr) auto;
      grid-template-rows: 58px minmax(0, 1fr);
      height: 100vh;
      width: 100vw;
      overflow: hidden;
      background: var(--surface-0);
      color: var(--text-primary);
    }

    .sidebar-header {
      grid-column: 1;
      grid-row: 1;
      background: var(--surface-1);
      border-right: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      min-width: 0;
    }

    .sidebar-body {
      grid-column: 1;
      grid-row: 2;
      background: var(--surface-1);
      border-right: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
    }

    .main-header {
      grid-column: 2 / 4;
      grid-row: 1;
      background: var(--surface-1);
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      min-width: 0;
    }

    .main-body {
      grid-column: 2;
      grid-row: 2;
      display: flex;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
      overflow: hidden;
      background: var(--surface-0);
    }

    .aside-body {
      grid-column: 3;
      grid-row: 2;
      width: 272px;
      background: var(--surface-1);
      border-left: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow-y: auto;
    }

    @media (max-width: 900px) {
      :host {
        grid-template-columns: 240px minmax(0, 1fr) auto;
      }
      .aside-body {
        width: 230px;
      }
    }
  `

  @property({ type: Boolean }) showAside = false

  render() {
    return html`
      <div class="sidebar-header">
        <slot name="header"></slot>
      </div>
      <div class="main-header">
        <slot name="subroute-header"></slot>
      </div>
      <div class="sidebar-body">
        <slot name="list"></slot>
      </div>
      <div class="main-body">
        <slot name="subroute"></slot>
      </div>
      ${
        this.showAside
          ? html`<div class="aside-body">
              <slot name="aside"></slot>
            </div>`
          : nothing
      }
    `
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "app-layout": AppLayout
  }
}
