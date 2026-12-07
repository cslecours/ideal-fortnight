import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml.js"
import { render } from "../../xml/render.js"
import { isUnstyledMessage, parseInlineStyling, parseMessageStyling, stripMessageStyling, unstyledElement } from "./messageStyling.js"

describe("XEP-0393 Message Styling", () => {
  it("parses inline strong, emphasis, strike, nested spans, and literal preformatted spans", () => {
    expect(parseInlineStyling("Hello *bold* _italic_ ~gone~ `not *bold*`!")).toEqual([
      { type: "text", text: "Hello " },
      { type: "strong", children: [{ type: "text", text: "bold" }] },
      { type: "text", text: " " },
      { type: "emphasis", children: [{ type: "text", text: "italic" }] },
      { type: "text", text: " " },
      { type: "strike", children: [{ type: "text", text: "gone" }] },
      { type: "text", text: " " },
      { type: "pre", text: "not *bold*" },
      { type: "text", text: "!" },
    ])

    // Nested emphasis inside strong
    expect(parseInlineStyling("*bold _and italic_*")).toEqual([
      {
        type: "strong",
        children: [
          { type: "text", text: "bold " },
          { type: "emphasis", children: [{ type: "text", text: "and italic" }] },
        ],
      },
    ])

    // Snake_case and spaces inside markers are NOT styled per XEP-0393 §4.2
    expect(parseInlineStyling("snake_case_var and * not bold *")).toEqual([{ type: "text", text: "snake_case_var and * not bold *" }])
  })

  it("parses block quotes (including nested quotes), fenced preformatted blocks, and strips styling", () => {
    const input = ["> Outer quote", "> > Nested *quote*", "```ts", "const x = *1*;", "```", "Normal _text_"].join("\n")

    const blocks = parseMessageStyling(input)
    expect(blocks).toEqual([
      {
        type: "quote",
        blocks: [
          { type: "paragraph", spans: [{ type: "text", text: "Outer quote" }] },
          {
            type: "quote",
            blocks: [
              {
                type: "paragraph",
                spans: [
                  { type: "text", text: "Nested " },
                  { type: "strong", children: [{ type: "text", text: "quote" }] },
                ],
              },
            ],
          },
        ],
      },
      { type: "preformatted", info: "ts", text: "const x = *1*;" },
      {
        type: "paragraph",
        spans: [
          { type: "text", text: "Normal " },
          { type: "emphasis", children: [{ type: "text", text: "text" }] },
        ],
      },
    ])

    expect(stripMessageStyling(input)).toBe("Outer quote\nNested quote\nconst x = *1*;\nNormal text")
  })

  it("builds and detects XEP-0393 <unstyled/> hint", () => {
    expect(render(unstyledElement())).toBe('<unstyled xmlns="urn:xmpp:styling:0"/>')
    const unstyledMsg = parseXml('<message xmlns="jabber:client"><body>*raw*</body><unstyled xmlns="urn:xmpp:styling:0"/></message>')
    const normalMsg = parseXml('<message xmlns="jabber:client"><body>*bold*</body></message>')
    expect(isUnstyledMessage(unstyledMsg)).toBe(true)
    expect(isUnstyledMessage(normalMsg)).toBe(false)
  })
})
