import { parseDataForms } from "../extensions/dataForms"
import { buildCapabilities, type CapabilityForm } from "./caps/capabilities"

function parseDiscoForms(element: Element): CapabilityForm[] {
  const forms: CapabilityForm[] = []
  for (const form of parseDataForms(element)) {
    if (!form.formType) {
      continue
    }
    forms.push({
      formType: form.formType,
      fields: form.fields
        .filter((f): f is typeof f & { var: string } => !!f.var && f.var !== "FORM_TYPE")
        .map((f) => ({ var: f.var, values: f.values })),
    })
  }
  return forms
}

export const fromDiscoResult = (element: Element) => {
  const identities = Array.from(element.getElementsByTagName("identity")).map((identity) => {
    return {
      name: identity.getAttribute("name") ?? "",
      type: identity.getAttribute("type") ?? "",
      category: identity.getAttribute("category") ?? "",
      lang: identity.getAttribute("xml:lang") ?? undefined,
    }
  })

  const features = Array.from(element.getElementsByTagName("feature")).map((x) => x.getAttribute("var") ?? "")
  const forms = parseDiscoForms(element)

  return buildCapabilities(
    identities,
    features,
    forms.map((f) => f.formType),
    forms.length > 0 ? forms : undefined
  )
}
