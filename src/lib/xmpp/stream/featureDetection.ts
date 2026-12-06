import { isElement } from "../../xml/parseXml"
import { Namespaces } from "../namespaces"

export function isStreamFeatures(element: Element) {
  return element.tagName === "stream:features" || (element.tagName === "features" && element.getAttribute("xmlns") === Namespaces.STREAM)
}

export function featureDetection(element: Element) {
  const features = Array.from(element.childNodes).filter(isElement)

  return features.map((x) => ({
    name: x.tagName,
    xmlns: x.attributes.getNamedItem("xmlns")?.nodeValue,
    value: Array.from(x.childNodes),
    element: x,
  }))
}

export function hasFeature(features: ReturnType<typeof featureDetection> | undefined, featureName: string, xmlns?: string) {
  if (!features) return null

  const feature =
    features
      ?.find((x) => x.name === featureName && (xmlns === undefined || x.xmlns === xmlns))
      ?.value.map((x) => x.textContent)
      .filter(<T>(x: T): x is NonNullable<T> => !!x)
      .flatMap((x) => x) || null

  return feature
}

/**
 * Extract XEP-0440 SASL channel-binding type names from `<sasl-channel-binding xmlns="urn:xmpp:sasl-cb:0"/>`.
 * Returns `undefined` when the server did not advertise the XEP-0440 stream feature at all.
 */
export function extractChannelBindingTypes(features: ReturnType<typeof featureDetection> | undefined): string[] | undefined {
  if (!features) return undefined
  const cbFeature = features.find((x) => x.name === "sasl-channel-binding" && x.xmlns === Namespaces.SASL_CB)
  if (!cbFeature) return undefined

  return cbFeature.value
    .filter(isElement)
    .filter((el) => el.tagName === "channel-binding")
    .map((el) => el.getAttribute("type"))
    .filter((type): type is string => Boolean(type))
}
