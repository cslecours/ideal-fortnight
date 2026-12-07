import { describe, expect, it } from "vitest"
import { parseXml } from "../../xml/parseXml.js"
import { render } from "../../xml/render.js"
import { Namespaces } from "../namespaces.js"
import {
  computeFileHash,
  decryptEsfsFile,
  encryptFileForEsfs,
  fileMetadataElement,
  fileSharingElement,
  parseFileMetadata,
  parseFileSharing,
} from "./fileSharing.js"

describe("File Metadata, SFS & ESFS (XEP-0446, XEP-0447, XEP-0448, XEP-0300)", () => {
  it("builds and parses XEP-0446 file metadata with hashes, dimensions, date, and thumbnails", async () => {
    const bytes = new TextEncoder().encode("hello stateless file sharing")
    const hash = await computeFileHash(bytes, "sha-256")
    const date = new Date("2026-06-01T12:00:00.000Z")

    const xml = render(
      fileMetadataElement({
        name: "photo.jpg",
        mediaType: "image/jpeg",
        size: bytes.byteLength,
        desc: "Sunset photo",
        width: 1920,
        height: 1080,
        date,
        hashes: [hash],
        thumbnails: [{ uri: "data:image/png;base64,AAAA", mediaType: "image/png", width: 128, height: 72 }],
      })
    )

    expect(xml).toContain('<file xmlns="urn:xmpp:file:metadata:0">')
    expect(xml).toContain("<media-type>image/jpeg</media-type>")
    expect(xml).toContain("<name>photo.jpg</name>")
    expect(xml).toContain(`<hash xmlns="urn:xmpp:hashes:2" algo="sha-256">${hash.value}</hash>`)
    expect(xml).toContain(
      '<thumbnail xmlns="urn:xmpp:thumbs:1" uri="data:image/png;base64,AAAA" media-type="image/png" width="128" height="72"/>'
    )

    const parsed = parseFileMetadata(parseXml(xml))
    expect(parsed).toEqual({
      name: "photo.jpg",
      mediaType: "image/jpeg",
      size: bytes.byteLength,
      desc: "Sunset photo",
      width: 1920,
      height: 1080,
      date,
      hashes: [hash],
      thumbnails: [{ uri: "data:image/png;base64,AAAA", mediaType: "image/png", width: 128, height: 72 }],
    })
  })

  it("builds and parses XEP-0447 Stateless File Sharing attachments with plaintext and ESFS sources", () => {
    const attachmentXml = render(
      fileSharingElement({
        id: "share-1",
        disposition: "inline",
        file: { name: "diagram.png", mediaType: "image/png", size: 4096 },
        urls: ["https://upload.example.com/diagram.png"],
      })
    )

    const msg = parseXml(`<message xmlns="jabber:client" type="chat" from="alice@example.com/web">${attachmentXml}</message>`)
    const attachments = parseFileSharing(msg)
    expect(attachments).toEqual([
      {
        id: "share-1",
        disposition: "inline",
        file: { name: "diagram.png", mediaType: "image/png", size: 4096 },
        urls: ["https://upload.example.com/diagram.png"],
        encryptedSources: [],
      },
    ])
  })

  it("encrypts and decrypts files with XEP-0448 ESFS (AES-256-GCM & AES-128-GCM) and detects tampering", async () => {
    const plaintext = new TextEncoder().encode("Top secret document payload for ESFS!")

    // AES-256-GCM (default)
    const enc256 = await encryptFileForEsfs(plaintext)
    expect(enc256.cipher).toBe(Namespaces.CIPHER_AES_256_GCM_NOPADDING)

    const sfsXml = render(
      fileSharingElement({
        disposition: "attachment",
        file: {
          name: "secret.txt",
          mediaType: "text/plain",
          size: plaintext.byteLength,
          hashes: [enc256.plaintextHash],
        },
        encryptedSources: [
          {
            cipher: enc256.cipher,
            key: enc256.key,
            iv: enc256.iv,
            hashes: [enc256.ciphertextHash],
            urls: ["https://upload.example.com/secret.bin"],
          },
        ],
      })
    )

    const parsed = parseFileSharing(parseXml(sfsXml))
    expect(parsed).toHaveLength(1)
    expect(parsed[0].encryptedSources).toHaveLength(1)
    expect(parsed[0].encryptedSources[0].urls).toEqual(["https://upload.example.com/secret.bin"])

    const decrypted = await decryptEsfsFile(enc256.ciphertext, parsed[0].encryptedSources[0])
    expect(new TextDecoder().decode(decrypted)).toBe("Top secret document payload for ESFS!")

    // Tampered ciphertext fails hash verification before decrypt
    const tampered = new Uint8Array(enc256.ciphertext)
    tampered[0] ^= 0xff
    await expect(decryptEsfsFile(tampered, parsed[0].encryptedSources[0])).rejects.toThrow("hash mismatch")

    // AES-128-GCM round-trip
    const enc128 = await encryptFileForEsfs(plaintext, { cipher: Namespaces.CIPHER_AES_128_GCM_NOPADDING })
    const dec128 = await decryptEsfsFile(enc128.ciphertext, {
      cipher: enc128.cipher,
      key: enc128.key,
      iv: enc128.iv,
    })
    expect(new TextDecoder().decode(dec128)).toBe("Top secret document payload for ESFS!")
  })
})
