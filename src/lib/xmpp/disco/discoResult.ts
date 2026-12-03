import { Namespaces } from "../namespaces"
import { buildCapabilities, type CapabilityForm, type CapabilityFormField } from "./caps/capabilities"

function parseDiscoForms(element: Element): CapabilityForm[] {
  const forms: CapabilityForm[] = []
  const xElements = Array.from(element.getElementsByTagName("x"))

  for (const xEl of xElements) {
    if (xEl.getAttribute("xmlns") !== Namespaces.DATA) {
      continue
    }

    let formType: string | undefined
    const fields: CapabilityFormField[] = []

    for (const fieldEl of Array.from(xEl.getElementsByTagName("field"))) {
      const fieldVar = fieldEl.getAttribute("var")
      if (!fieldVar) {
        continue
      }
      const values = Array.from(fieldEl.getElementsByTagName("value")).map((v) => v.textContent ?? "")
      if (fieldVar === "FORM_TYPE") {
        formType = values[0]
      } else {
        fields.push({ var: fieldVar, values })
      }
    }

    if (formType) {
      forms.push({ formType, fields })
    }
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
