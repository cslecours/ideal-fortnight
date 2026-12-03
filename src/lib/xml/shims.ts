type XmlDomModule = typeof import("@xmldom/xmldom")

let xmldom: XmlDomModule | undefined

const needsNodeShim =
  typeof globalThis.document === "undefined" ||
  typeof globalThis.document.implementation === "undefined" ||
  typeof globalThis.XMLSerializer === "undefined" ||
  typeof globalThis.DOMParser === "undefined"

if (needsNodeShim) {
  const pkg = "@xmldom/xmldom"
  xmldom = (await import(/* @vite-ignore */ pkg)) as XmlDomModule
}

export const getDummyXMLDomDocument = (): Document => {
  if (typeof globalThis.document !== "undefined" && typeof globalThis.document.implementation !== "undefined") {
    return globalThis.document.implementation.createDocument(null, null)
  }
  if (!xmldom) {
    throw new Error("DOMImplementation is unavailable and @xmldom/xmldom could not be loaded")
  }
  return new xmldom.DOMImplementation().createDocument(null, "") as unknown as Document
}

export function getXmlSerializer(): XMLSerializer {
  if (typeof globalThis.XMLSerializer !== "undefined") {
    return new globalThis.XMLSerializer()
  }
  if (!xmldom) {
    throw new Error("XMLSerializer is unavailable and @xmldom/xmldom could not be loaded")
  }
  return new xmldom.XMLSerializer() as unknown as XMLSerializer
}

export function getXMLParser(): DOMParser {
  if (typeof globalThis.DOMParser !== "undefined") {
    return new globalThis.DOMParser()
  }
  if (!xmldom) {
    throw new Error("DOMParser is unavailable and @xmldom/xmldom could not be loaded")
  }
  return new xmldom.DOMParser() as unknown as DOMParser
}
