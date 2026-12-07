import { createElement as h } from "../../xml/createElement.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { buildDataForm } from "../extensions/dataForms.js"
import { Namespaces } from "../namespaces.js"
import type { Capabilities } from "./caps/capabilities.js"

export interface DiscoItem {
  jid: string
  node?: string
  name?: string
}

export const discoInfoQueryStanza = (node?: string) => {
  return h("query", { xmlns: Namespaces.DISCO_INFO, node })
}

export const discoItemsQueryStanza = (node?: string) => {
  return h("query", { xmlns: Namespaces.DISCO_ITEMS, node })
}

export const discoInfoResultStanza = (capabilities: Capabilities, node?: string): XmlElement => {
  const children: XmlElement[] = [
    ...capabilities.identities.map((id) =>
      h("identity", {
        category: id.category,
        type: id.type,
        name: id.name,
        "xml:lang": id.lang,
      })
    ),
    ...capabilities.features.map((feature) => h("feature", { var: feature })),
    ...(capabilities.forms ?? []).map((form) =>
      buildDataForm({
        type: "result",
        formType: form.formType,
        fields: form.fields.map((f) => ({ var: f.var, values: f.values })),
      })
    ),
  ]

  return h("query", { xmlns: Namespaces.DISCO_INFO, node }, children.length > 0 ? children : undefined)
}

export const discoItemsResultStanza = (items: DiscoItem[], node?: string): XmlElement => {
  const children = items.map((item) => h("item", { jid: item.jid, node: item.node, name: item.name }))
  return h("query", { xmlns: Namespaces.DISCO_ITEMS, node }, children.length > 0 ? children : undefined)
}
