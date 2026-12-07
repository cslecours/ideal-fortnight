// XEP-0115 https://xmpp.org/extensions/xep-0115.html

import { sha1 } from "../../../crypto/crypto.ponyfill.js"

export interface CapabilityIdentity {
  category: string
  type: string
  name?: string
  lang?: string
}

export interface CapabilityFormField {
  var: string
  values: string[]
}

export interface CapabilityForm {
  formType: string
  fields: CapabilityFormField[]
}

export interface Capabilities {
  identities: CapabilityIdentity[]
  features: string[]
  formTypes: string[]
  forms?: CapabilityForm[]
}

const utf8Encoder = new TextEncoder()

/**
 * RFC 4790 i;octet comparison on UTF-8 encoded strings as mandated by XEP-0115 §5.1.
 */
export function compareOctets(a: string, b: string): number {
  const bytesA = utf8Encoder.encode(a)
  const bytesB = utf8Encoder.encode(b)
  const len = Math.min(bytesA.length, bytesB.length)
  for (let i = 0; i < len; i++) {
    if (bytesA[i] !== bytesB[i]) {
      return bytesA[i] - bytesB[i]
    }
  }
  return bytesA.length - bytesB.length
}

function sortIdentities(identities: CapabilityIdentity[]): CapabilityIdentity[] {
  return identities.slice().sort((a, b) => {
    return (
      compareOctets(a.category, b.category) ||
      compareOctets(a.type, b.type) ||
      compareOctets(a.lang ?? "", b.lang ?? "") ||
      compareOctets(a.name ?? "", b.name ?? "")
    )
  })
}

function sortForms(forms: CapabilityForm[]): CapabilityForm[] {
  return forms
    .slice()
    .sort((a, b) => compareOctets(a.formType, b.formType))
    .map((form) => ({
      formType: form.formType,
      fields: form.fields
        .filter((f) => f.var !== "FORM_TYPE")
        .slice()
        .sort((a, b) => compareOctets(a.var, b.var))
        .map((f) => ({
          var: f.var,
          values: f.values.slice().sort(compareOctets),
        })),
    }))
}

export function buildCapabilities(
  identities: Capabilities["identities"],
  features: Capabilities["features"],
  formTypes: Capabilities["formTypes"] = [],
  forms?: CapabilityForm[]
): Capabilities {
  const sortedForms = forms ? sortForms(forms) : undefined
  const resolvedFormTypes = sortedForms ? sortedForms.map((f) => f.formType) : formTypes.slice().sort(compareOctets)
  return {
    identities: sortIdentities(identities),
    features: features.slice().sort(compareOctets),
    formTypes: resolvedFormTypes,
    ...(sortedForms ? { forms: sortedForms } : {}),
  }
}

export function toVerString(d: Capabilities): string {
  const identitiesHash = sortIdentities(d.identities)
    .map(({ category, type, lang, name }) => `${[category, type, lang ?? "", name ?? ""].join("/")}<`)
    .join("")

  const featuresHash = d.features
    .slice()
    .sort(compareOctets)
    .map((x) => `${x}<`)
    .join("")

  let formsHash = ""
  if (d.forms && d.forms.length > 0) {
    formsHash = sortForms(d.forms)
      .map((form) => {
        const fieldsPart = form.fields.map((field) => `${field.var}<${field.values.map((v) => `${v}<`).join("")}`).join("")
        return `${form.formType}<${fieldsPart}`
      })
      .join("")
  } else if (d.formTypes && d.formTypes.length > 0) {
    formsHash = d.formTypes
      .slice()
      .sort(compareOctets)
      .map((x) => `${x}<`)
      .join("")
  }

  return identitiesHash + featuresHash + formsHash
}

export function toVerHash(d: Capabilities) {
  return sha1(toVerString(d))
}
