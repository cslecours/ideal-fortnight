import { createElement as h } from "../../xml/createElement.js"
import { isElement } from "../../xml/parseXml.js"
import type { XmlElement } from "../../xml/xmlElement.js"
import { Namespaces } from "../namespaces.js"

// XEP-0004: Data Forms — https://xmpp.org/extensions/xep-0004.html

export type DataFormType = "form" | "submit" | "cancel" | "result"

export type DataFormFieldType =
  | "boolean"
  | "fixed"
  | "hidden"
  | "jid-multi"
  | "jid-single"
  | "list-multi"
  | "list-single"
  | "text-multi"
  | "text-private"
  | "text-single"

export interface DataFormOption {
  label?: string
  value: string
}

export interface DataFormField {
  var?: string
  type?: DataFormFieldType
  label?: string
  desc?: string
  required?: boolean
  values: string[]
  options?: DataFormOption[]
}

export interface DataForm {
  type: DataFormType
  title?: string
  instructions?: string[]
  fields: DataFormField[]
  formType?: string
}

export function buildDataForm(form: DataForm): XmlElement {
  const children: XmlElement[] = []

  if (form.title) {
    children.push(h("title", {}, form.title))
  }
  if (form.instructions) {
    for (const instruction of form.instructions) {
      children.push(h("instructions", {}, instruction))
    }
  }

  const hasFormTypeField = form.fields.some((f) => f.var === "FORM_TYPE")
  if (form.formType && !hasFormTypeField) {
    children.push(h("field", { var: "FORM_TYPE", type: "hidden" }, h("value", {}, form.formType)))
  }

  for (const field of form.fields) {
    const fieldChildren: XmlElement[] = []
    if (field.desc) {
      fieldChildren.push(h("desc", {}, field.desc))
    }
    if (field.required) {
      fieldChildren.push(h("required"))
    }
    for (const value of field.values) {
      fieldChildren.push(h("value", {}, value))
    }
    if (field.options) {
      for (const option of field.options) {
        fieldChildren.push(h("option", { label: option.label }, h("value", {}, option.value)))
      }
    }
    children.push(
      h("field", { var: field.var, type: field.type, label: field.label }, fieldChildren.length > 0 ? fieldChildren : undefined)
    )
  }

  return h("x", { xmlns: Namespaces.DATA, type: form.type }, children.length > 0 ? children : undefined)
}

export function buildSubmitForm(formType: string, values: Record<string, string | string[] | boolean | undefined>): XmlElement {
  const fields: DataFormField[] = [{ var: "FORM_TYPE", type: "hidden", values: [formType] }]

  for (const [key, rawValue] of Object.entries(values)) {
    if (rawValue === undefined) {
      continue
    }
    if (typeof rawValue === "boolean") {
      fields.push({ var: key, values: [rawValue ? "1" : "0"] })
    } else if (Array.isArray(rawValue)) {
      fields.push({ var: key, values: rawValue })
    } else {
      fields.push({ var: key, values: [rawValue] })
    }
  }

  return buildDataForm({ type: "submit", fields })
}

export function parseDataForm(xElement: Element): DataForm {
  const type = (xElement.getAttribute("type") ?? "form") as DataFormType
  let title: string | undefined
  const instructions: string[] = []
  const fields: DataFormField[] = []

  for (const child of Array.from(xElement.childNodes)) {
    if (!isElement(child)) continue

    if (child.tagName === "title") {
      title = child.textContent ?? undefined
    } else if (child.tagName === "instructions") {
      if (child.textContent) {
        instructions.push(child.textContent)
      }
    } else if (child.tagName === "field") {
      const fieldVar = child.getAttribute("var") ?? undefined
      const fieldType = (child.getAttribute("type") ?? undefined) as DataFormFieldType | undefined
      const label = child.getAttribute("label") ?? undefined
      let desc: string | undefined
      let required = false
      const values: string[] = []
      const options: DataFormOption[] = []

      for (const fc of Array.from(child.childNodes)) {
        if (!isElement(fc)) continue
        if (fc.tagName === "desc") {
          desc = fc.textContent ?? undefined
        } else if (fc.tagName === "required") {
          required = true
        } else if (fc.tagName === "value") {
          values.push(fc.textContent ?? "")
        } else if (fc.tagName === "option") {
          const optValue = Array.from(fc.childNodes).find((n): n is Element => isElement(n) && n.tagName === "value")?.textContent ?? ""
          options.push({ label: fc.getAttribute("label") ?? undefined, value: optValue })
        }
      }

      fields.push({
        var: fieldVar,
        type: fieldType,
        label,
        ...(desc !== undefined ? { desc } : {}),
        ...(required ? { required } : {}),
        values,
        ...(options.length > 0 ? { options } : {}),
      })
    }
  }

  const formType = fields.find((f) => f.var === "FORM_TYPE")?.values[0]

  return {
    type,
    ...(title !== undefined ? { title } : {}),
    ...(instructions.length > 0 ? { instructions } : {}),
    fields,
    ...(formType !== undefined ? { formType } : {}),
  }
}

export function parseDataForms(parentElement: Element): DataForm[] {
  const forms: DataForm[] = []
  const xElements =
    parentElement.tagName === "x" && parentElement.getAttribute("xmlns") === Namespaces.DATA
      ? [parentElement]
      : Array.from(parentElement.getElementsByTagName("x")).filter((el) => el.getAttribute("xmlns") === Namespaces.DATA)

  for (const xEl of xElements) {
    forms.push(parseDataForm(xEl))
  }
  return forms
}

export function getFieldValues(form: DataForm, fieldVar: string): string[] {
  return form.fields.find((f) => f.var === fieldVar)?.values ?? []
}

export function getFieldValue(form: DataForm, fieldVar: string): string | undefined {
  return getFieldValues(form, fieldVar)[0]
}
