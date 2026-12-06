import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml"
import { Namespaces } from "../namespaces"
import { featureDetection, hasFeature, isStreamFeatures } from "./featureDetection"

describe("featureDetection", () => {
  it("works", () => {
    const element = parseXml(
      "<stream:features xmlns:stream='http://etherx.jabber.org/streams'><mechanisms xmlns='urn:ietf:params:xml:ns:xmpp-sasl'><mechanism>PLAIN</mechanism></mechanisms></stream:features>"
    )
    expect(isStreamFeatures(element)).toBe(true)

    const features = featureDetection(element)
    const saslFeature = hasFeature(features, "mechanisms", Namespaces.SASL)
    expect(saslFeature).toStrictEqual(["PLAIN"])
  })

  it("matches unprefixed <features xmlns='http://etherx.jabber.org/streams'> and enforces explicit xmlns", () => {
    const element = parseXml(
      "<features xmlns='http://etherx.jabber.org/streams'><csi/><bind xmlns='urn:ietf:params:xml:ns:xmpp-bind'/></features>"
    )
    expect(isStreamFeatures(element)).toBe(true)

    const features = featureDetection(element)
    expect(hasFeature(features, "bind", Namespaces.BIND)).toStrictEqual([])
    expect(hasFeature(features, "csi", Namespaces.CSI)).toBeNull()
    expect(hasFeature(features, "csi")).toStrictEqual([])
  })
})
