import { createElement as h } from "../../xml/createElement.js"
import { fromElement } from "../../xml/fromElement.js"
import { findChildElement, getChildElements, isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { type DiscoItem, discoItemsQueryStanza } from "../disco/discoElements.js"
import { type DataForm, parseDataForms } from "../extensions/dataForms.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { StanzaError } from "../xmpp.errors.js"

// XEP-0050: Ad-Hoc Commands — https://xmpp.org/extensions/xep-0050.html

export type AdHocCommandAction = "execute" | "cancel" | "prev" | "next" | "complete"
export type AdHocCommandStepAction = "prev" | "next" | "complete"
export type AdHocCommandStatus = "executing" | "completed" | "canceled"
export type AdHocCommandNoteType = "info" | "warn" | "error"

export interface AdHocCommandNote {
  type: AdHocCommandNoteType
  text: string
}

export interface AdHocCommandActions {
  execute?: AdHocCommandStepAction
  allowed: AdHocCommandStepAction[]
}

export interface AdHocCommandResponse {
  node: string
  sessionId?: string
  status: AdHocCommandStatus
  actions?: AdHocCommandActions
  notes: AdHocCommandNote[]
  forms: DataForm[]
  raw: Element
}

export interface AdHocCommandRequest {
  from?: string
  node: string
  sessionId?: string
  action: AdHocCommandAction
  form?: DataForm
  raw: Element
}

export interface AdHocCommandHandlerResult {
  sessionId?: string
  status: AdHocCommandStatus
  actions?: AdHocCommandActions
  notes?: AdHocCommandNote[]
  form?: XmlElement
}

export type AdHocCommandHandler = (request: AdHocCommandRequest) => AdHocCommandHandlerResult | Promise<AdHocCommandHandlerResult>

export interface AdHocCommandsPluginOptions {
  /** Optional DiscoPlugin to advertise `http://jabber.org/protocol/commands`. */
  disco?: DiscoPlugin
}

const VALID_STEP_ACTIONS = new Set<string>(["prev", "next", "complete"])
const VALID_NOTE_TYPES = new Set<string>(["info", "warn", "error"])
const VALID_STATUSES = new Set<string>(["executing", "completed", "canceled"])
const VALID_ACTIONS = new Set<string>(["execute", "cancel", "prev", "next", "complete"])

/** Build a XEP-0050 `<command xmlns="http://jabber.org/protocol/commands">` request element. */
export function buildCommandElement(options: {
  node: string
  action?: AdHocCommandAction
  sessionId?: string
  form?: XmlElement
}): XmlElement {
  return h(
    "command",
    {
      xmlns: Namespaces.COMMANDS,
      node: options.node,
      ...(options.sessionId !== undefined ? { sessionid: options.sessionId } : {}),
      ...(options.action !== undefined ? { action: options.action } : {}),
    },
    options.form
  )
}

/** Build a XEP-0050 `<command xmlns="http://jabber.org/protocol/commands">` responder result element. */
export function buildCommandResultElement(node: string, result: AdHocCommandHandlerResult): XmlElement {
  const children: XmlElement[] = []

  if (result.actions) {
    children.push(
      h(
        "actions",
        result.actions.execute ? { execute: result.actions.execute } : {},
        result.actions.allowed.map((act) => h(act))
      )
    )
  }

  if (result.notes) {
    for (const note of result.notes) {
      children.push(h("note", { type: note.type }, note.text))
    }
  }

  if (result.form) {
    children.push(result.form)
  }

  return h(
    "command",
    {
      xmlns: Namespaces.COMMANDS,
      node,
      status: result.status,
      ...(result.sessionId !== undefined ? { sessionid: result.sessionId } : {}),
    },
    children.length > 0 ? children : undefined
  )
}

/** Parse a XEP-0050 `<command>` response from an `<iq type="result">` stanza (or directly). */
export function parseCommandResponse(iqResult: Element): AdHocCommandResponse | undefined {
  const cmdEl =
    iqResult.tagName === "command" && iqResult.getAttribute("xmlns") === Namespaces.COMMANDS
      ? iqResult
      : findChildElement(iqResult, "command", Namespaces.COMMANDS)

  if (!cmdEl) {
    return undefined
  }

  const node = cmdEl.getAttribute("node")
  const rawStatus = cmdEl.getAttribute("status")
  if (!node || !rawStatus || !VALID_STATUSES.has(rawStatus)) {
    return undefined
  }

  const sessionId = cmdEl.getAttribute("sessionid") ?? undefined
  let actions: AdHocCommandActions | undefined
  const notes: AdHocCommandNote[] = []

  for (const child of Array.from(cmdEl.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "actions") {
      const executeAttr = child.getAttribute("execute")
      const execute = executeAttr && VALID_STEP_ACTIONS.has(executeAttr) ? (executeAttr as AdHocCommandStepAction) : undefined
      const allowed: AdHocCommandStepAction[] = []
      for (const actChild of Array.from(child.childNodes)) {
        if (isElement(actChild) && VALID_STEP_ACTIONS.has(actChild.tagName)) {
          allowed.push(actChild.tagName as AdHocCommandStepAction)
        }
      }
      actions = {
        ...(execute !== undefined ? { execute } : {}),
        allowed,
      }
    } else if (child.tagName === "note") {
      const rawType = child.getAttribute("type")
      const type = rawType && VALID_NOTE_TYPES.has(rawType) ? (rawType as AdHocCommandNoteType) : "info"
      notes.push({ type, text: child.textContent ?? "" })
    }
  }

  const forms = parseDataForms(cmdEl)

  return {
    node,
    ...(sessionId !== undefined ? { sessionId } : {}),
    status: rawStatus as AdHocCommandStatus,
    ...(actions !== undefined ? { actions } : {}),
    notes,
    forms,
    raw: cmdEl,
  }
}

export class AdHocCommandsPlugin extends BaseXMPPPlugin {
  private handlers = new Map<string, { name: string; handler: AdHocCommandHandler }>()

  constructor(
    private xmpp: XMPPPluginAPI,
    options: AdHocCommandsPluginOptions = {}
  ) {
    super()
    this.registerDiscoFeature(options.disco, Namespaces.COMMANDS)

    this.addCleanup(
      this.xmpp.registerIqHandler({ type: "set", childTagName: "command", xmlns: Namespaces.COMMANDS }, async (iq, cmdEl) => {
        const node = cmdEl.getAttribute("node")
        if (!node) {
          throw new StanzaError("modify", "bad-request")
        }
        const registered = this.handlers.get(node)
        if (!registered) {
          throw new StanzaError("cancel", "item-not-found")
        }

        const rawAction = cmdEl.getAttribute("action") ?? "execute"
        const action = (VALID_ACTIONS.has(rawAction) ? rawAction : "execute") as AdHocCommandAction
        const sessionId = cmdEl.getAttribute("sessionid") ?? undefined
        const from = iq.getAttribute("from") ?? undefined
        const form = parseDataForms(cmdEl)[0]

        const result = await registered.handler({
          ...(from !== undefined ? { from } : {}),
          node,
          ...(sessionId !== undefined ? { sessionId } : {}),
          action,
          ...(form !== undefined ? { form } : {}),
          raw: cmdEl,
        })

        return buildCommandResultElement(node, result)
      })
    )
  }

  /** Discover available Ad-Hoc Commands on `to` via XEP-0030 `disco#items` on `http://jabber.org/protocol/commands`. */
  async listCommands(to: string): Promise<DiscoItem[]> {
    const result = await this.xmpp.sendIq("get", { to }, discoItemsQueryStanza(Namespaces.COMMANDS))
    const queryEl = findChildElement(result, "query", Namespaces.DISCO_ITEMS)
    return queryEl ? getChildElements(queryEl, "item").map((el) => fromElement<DiscoItem>(el, false)) : []
  }

  /** Execute an Ad-Hoc Command (or submit a follow-up stage action). */
  async executeCommand(
    to: string,
    node: string,
    options: { action?: AdHocCommandAction; sessionId?: string; form?: XmlElement } = {}
  ): Promise<AdHocCommandResponse> {
    const result = await this.xmpp.sendIq(
      "set",
      { to },
      buildCommandElement({
        node,
        action: options.action ?? "execute",
        ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
        ...(options.form !== undefined ? { form: options.form } : {}),
      })
    )
    const parsed = parseCommandResponse(result)
    if (!parsed) {
      throw new Error(`Invalid Ad-Hoc Command response for node "${node}"`)
    }
    return parsed
  }

  /** Advance a multi-stage command session using `action="next"`. */
  nextStage(to: string, previous: Pick<AdHocCommandResponse, "node" | "sessionId">, form?: XmlElement): Promise<AdHocCommandResponse> {
    return this.executeCommand(to, previous.node, { action: "next", sessionId: previous.sessionId, form })
  }

  /** Step backward in a multi-stage command session using `action="prev"`. */
  prevStage(to: string, previous: Pick<AdHocCommandResponse, "node" | "sessionId">, form?: XmlElement): Promise<AdHocCommandResponse> {
    return this.executeCommand(to, previous.node, { action: "prev", sessionId: previous.sessionId, form })
  }

  /** Complete an active command session using `action="complete"`. */
  completeCommand(
    to: string,
    previous: Pick<AdHocCommandResponse, "node" | "sessionId">,
    form?: XmlElement
  ): Promise<AdHocCommandResponse> {
    return this.executeCommand(to, previous.node, { action: "complete", sessionId: previous.sessionId, form })
  }

  /** Cancel an active command session using `action="cancel"`. */
  cancelCommand(to: string, previous: Pick<AdHocCommandResponse, "node" | "sessionId">): Promise<AdHocCommandResponse> {
    return this.executeCommand(to, previous.node, { action: "cancel", sessionId: previous.sessionId })
  }

  /** Register a local Ad-Hoc Command responder for `node`. Returns an unsubscribe disposer. */
  registerCommand(node: string, name: string, handler: AdHocCommandHandler): () => void {
    this.handlers.set(node, { name, handler })
    return () => {
      if (this.handlers.get(node)?.handler === handler) {
        this.handlers.delete(node)
      }
    }
  }

  /** List locally registered Ad-Hoc Command nodes and names. */
  getRegisteredCommands(): Array<{ node: string; name: string }> {
    return Array.from(this.handlers.entries()).map(([node, { name }]) => ({ node, name }))
  }

  protected override onDispose(): void {
    this.handlers.clear()
  }
}
