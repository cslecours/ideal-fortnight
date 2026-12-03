import { describe, expect, it } from "vitest"
import { parseXml } from "../../../xml/parseXml"
import { fromDiscoResult } from "../discoResult"
import { buildCapabilities, toVerHash, toVerString } from "./capabilities"

describe("capabilities", () => {
  it("matches XEP-0115 §5.2 simple example", async () => {
    const capabilities = buildCapabilities(
      [{ category: "client", type: "pc", name: "Exodus 0.9.1" }],
      [
        "http://jabber.org/protocol/caps",
        "http://jabber.org/protocol/disco#info",
        "http://jabber.org/protocol/disco#items",
        "http://jabber.org/protocol/muc",
      ]
    )
    const result = await toVerHash(capabilities)
    expect(result).toBe("QgayPKawpkPSDYmwT/WM94uAlu0=")
  })

  it("matches XEP-0115 §5.3 complex example with multiple identities and XEP-0128 data form", async () => {
    const discoXml = `
      <iq from='benvolio@capulet.lit/230193' id='disco1' to='juliet@capulet.lit/chamber' type='result'>
        <query xmlns='http://jabber.org/protocol/disco#info' node='http://psi-im.org#q07IKJEyjvHSyhy//CH0CxmKi8w='>
          <identity xml:lang='en' category='client' name='Psi 0.11' type='pc'/>
          <identity xml:lang='el' category='client' name='Ψ 0.11' type='pc'/>
          <feature var='http://jabber.org/protocol/caps'/>
          <feature var='http://jabber.org/protocol/disco#info'/>
          <feature var='http://jabber.org/protocol/disco#items'/>
          <feature var='http://jabber.org/protocol/muc'/>
          <x xmlns='jabber:x:data' type='result'>
            <field var='FORM_TYPE' type='hidden'><value>urn:xmpp:dataforms:softwareinfo</value></field>
            <field var='ip_version'><value>ipv4</value><value>ipv6</value></field>
            <field var='os'><value>Mac</value></field>
            <field var='os_version'><value>10.5.1</value></field>
            <field var='software'><value>Psi</value></field>
            <field var='software_version'><value>0.11</value></field>
          </x>
        </query>
      </iq>`

    const capabilities = fromDiscoResult(parseXml(discoXml))
    expect(toVerString(capabilities)).toBe(
      "client/pc/el/Ψ 0.11<client/pc/en/Psi 0.11<http://jabber.org/protocol/caps<http://jabber.org/protocol/disco#info<http://jabber.org/protocol/disco#items<http://jabber.org/protocol/muc<urn:xmpp:dataforms:softwareinfo<ip_version<ipv4<ipv6<os<Mac<os_version<10.5.1<software<Psi<software_version<0.11<"
    )
    expect(await toVerHash(capabilities)).toBe("q07IKJEyjvHSyhy//CH0CxmKi8w=")
  })

  it("matches ejabberd server caps with formTypes", async () => {
    const caps = {
      identities: [
        {
          name: "ejabberd",
          type: "im",
          category: "server",
        },
      ],
      features: [
        "http://jabber.org/protocol/commands",
        "http://jabber.org/protocol/disco#info",
        "http://jabber.org/protocol/disco#items",
        "http://jabber.org/protocol/offline",
        "iq",
        "jabber:iq:last",
        "jabber:iq:version",
        "msgoffline",
        "presence",
        "urn:xmpp:carbons:2",
        "urn:xmpp:carbons:rules:0",
        "urn:xmpp:mam:0",
        "urn:xmpp:mam:1",
        "urn:xmpp:mam:2",
        "urn:xmpp:mam:tmp",
        "urn:xmpp:ping",
        "vcard-temp",
      ],
      formTypes: ["http://jabber.org/network/serverinfo"],
    }
    const hash = await toVerHash(caps)
    expect(hash).toBe("y+MrivqrOho22bVoG3kFFvnNx1A=")
  })

  it("sorts identities by category, type, lang (before name) using i;octet ordering", () => {
    const caps = buildCapabilities(
      [
        { category: "client", type: "pc", lang: "en", name: "Alpha" },
        { category: "client", type: "pc", lang: "de", name: "Zeta" },
      ],
      ["b", "A", "a"]
    )
    expect(caps.identities.map((i) => i.lang)).toEqual(["de", "en"])
    expect(caps.features).toEqual(["A", "a", "b"])
  })
})
