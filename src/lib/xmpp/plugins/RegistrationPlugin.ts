import { createElement as h } from "../../xml/createElement.js"
import { findChildElement, isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { BaseXMPPPlugin } from "../BasePlugin.js"
import type { DiscoPlugin } from "../disco/DiscoPlugin.js"
import { buildSubmitForm, type DataForm, parseDataForms } from "../extensions/dataForms.js"
import { Namespaces } from "../namespaces.js"
import type { XMPPPluginAPI } from "../XMPP.api.js"
import { parseOob } from "./HttpUploadPlugin.js"

// XEP-0077: In-Band Registration — https://xmpp.org/extensions/xep-0077.html

export interface RegistrationFields {
  username?: string
  password?: string
  email?: string
  nick?: string
  name?: string
  [key: string]: string | undefined
}

export interface RegistrationRequirements {
  registered: boolean
  instructions?: string
  /** Legacy field names requested by the server (e.g. `username`, `password`, `email`). */
  fields: string[]
  /** Any pre-populated legacy field values returned by the server. */
  values: Record<string, string>
  /** Optional XEP-0004 Data Form when the server uses extensible registration. */
  form?: DataForm
  /** Optional XEP-0066 Out-of-Band registration URL (web signup redirect). */
  oobUrl?: string
}

export interface RegistrationPluginOptions {
  disco?: DiscoPlugin
}

const RESERVED_REGISTER_TAGS = new Set(["registered", "instructions", "remove", "x"])

/** Parse a XEP-0077 `<iq type="result"><query xmlns="jabber:iq:register">...</query></iq>` response. */
export function parseRegistrationQuery(iqResult: Element): RegistrationRequirements {
  const queryEl =
    iqResult.tagName === "query" && iqResult.getAttribute("xmlns") === Namespaces.REGISTER
      ? iqResult
      : findChildElement(iqResult, "query", Namespaces.REGISTER)

  if (!queryEl) {
    return { registered: false, fields: [], values: {} }
  }

  let registered = false
  let instructions: string | undefined
  const fields: string[] = []
  const values: Record<string, string> = {}

  for (const child of Array.from(queryEl.childNodes)) {
    if (!isElement(child)) continue
    if (child.tagName === "registered") {
      registered = true
      continue
    }
    if (child.tagName === "instructions") {
      instructions = child.textContent ?? ""
      continue
    }
    if (RESERVED_REGISTER_TAGS.has(child.tagName)) {
      continue
    }
    fields.push(child.tagName)
    const text = child.textContent
    if (text) {
      values[child.tagName] = text
    }
  }

  const form = parseDataForms(queryEl)[0]
  const oob = parseOob(queryEl)

  return {
    registered,
    ...(instructions !== undefined ? { instructions } : {}),
    fields,
    values,
    ...(form !== undefined ? { form } : {}),
    ...(oob?.url !== undefined ? { oobUrl: oob.url } : {}),
  }
}

function isXmlElement(value: RegistrationFields | XmlElement): value is XmlElement {
  return typeof (value as XmlElement).tagName === "string"
}

/** Build a XEP-0077 `<query xmlns="jabber:iq:register">` element from legacy field values or a submit form. */
export function buildRegistrationQuery(fieldsOrForm: RegistrationFields | XmlElement): XmlElement {
  if (isXmlElement(fieldsOrForm)) {
    return h("query", { xmlns: Namespaces.REGISTER }, fieldsOrForm)
  }
  const children: XmlElement[] = []
  for (const [key, value] of Object.entries(fieldsOrForm)) {
    if (value !== undefined) {
      children.push(h(key, {}, value))
    }
  }
  return h("query", { xmlns: Namespaces.REGISTER }, children.length > 0 ? children : undefined)
}

export class RegistrationPlugin extends BaseXMPPPlugin {
  constructor(
    private xmpp: XMPPPluginAPI,
    options: RegistrationPluginOptions = {}
  ) {
    super()
    this.registerDiscoFeature(options.disco, Namespaces.REGISTER)
  }

  /**
   * Fetch registration requirements from `to` (or the connected server domain when omitted).
   */
  async getRegistrationInfo(to?: string): Promise<RegistrationRequirements> {
    const attrs = to ? { to } : {}
    const result = await this.xmpp.sendIq("get", attrs, h("query", { xmlns: Namespaces.REGISTER }))
    return parseRegistrationQuery(result)
  }

  /**
   * Register using legacy XEP-0077 fields (`username`, `password`, `email`, etc.).
   */
  async register(fields: RegistrationFields, to?: string): Promise<void> {
    const attrs = to ? { to } : {}
    await this.xmpp.sendIq("set", attrs, buildRegistrationQuery(fields))
  }

  /**
   * Register using a XEP-0004 Data Form inside `<query xmlns="jabber:iq:register">`.
   */
  async registerWithForm(
    values: Record<string, string | string[] | boolean | undefined>,
    to?: string,
    formType = Namespaces.REGISTER
  ): Promise<void> {
    const form = buildSubmitForm(formType, values)
    const attrs = to ? { to } : {}
    await this.xmpp.sendIq("set", attrs, buildRegistrationQuery(form))
  }

  /**
   * Change the authenticated user's password (XEP-0077 §3.3).
   */
  async changePassword(username: string, newPassword: string, to?: string): Promise<void> {
    const target = to ?? this.xmpp.context.domain
    const attrs = target ? { to: target } : {}
    await this.xmpp.sendIq("set", attrs, buildRegistrationQuery({ username, password: newPassword }))
  }

  /**
   * Cancel/delete the user's account or service registration (XEP-0077 §3.2 `<remove/>`).
   */
  async unregister(to?: string): Promise<void> {
    const attrs = to ? { to } : {}
    await this.xmpp.sendIq("set", attrs, h("query", { xmlns: Namespaces.REGISTER }, h("remove")))
  }
}
