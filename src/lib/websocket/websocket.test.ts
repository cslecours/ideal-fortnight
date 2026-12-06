import { afterEach, describe, expect, it, vi } from "vitest"
import { Websocket } from "./websocket"
import { ConnectionStatus } from "./websocket.models"

class StubRawWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  static instances: StubRawWebSocket[] = []

  public readyState = StubRawWebSocket.CONNECTING
  public closedWith: number[] = []
  public onopen: ((ev: Event) => void) | null = null
  public onclose: ((ev: CloseEvent) => void) | null = null
  public onerror: ((ev: Event) => void) | null = null
  public onmessage: ((ev: MessageEvent) => void) | null = null

  constructor(
    public readonly url: string | URL,
    public readonly protocols: string[]
  ) {
    StubRawWebSocket.instances.push(this)
  }

  close(code?: number) {
    this.closedWith.push(code ?? 1005)
    this.readyState = StubRawWebSocket.CLOSING
  }

  send(_data: string | Blob | BufferSource) {}

  simulateOpen() {
    this.readyState = StubRawWebSocket.OPEN
    this.onopen?.(new Event("open"))
  }

  simulateClose() {
    this.readyState = StubRawWebSocket.CLOSED
    this.onclose?.(new Event("close") as CloseEvent)
  }
}

describe("Websocket", () => {
  afterEach(() => {
    StubRawWebSocket.instances = []
    vi.unstubAllGlobals()
  })

  it("abort() immediately emits Closed without waiting for peer close handshake and detaches stale handlers", () => {
    vi.stubGlobal("WebSocket", StubRawWebSocket)
    const ws = new Websocket()
    const statuses: ConnectionStatus[] = []
    ws.connectionStatus$.subscribe((s) => statuses.push(s))

    ws.connect("wss://example.com/ws", ["xmpp"])
    const first = StubRawWebSocket.instances[0]
    first.simulateOpen()
    expect(statuses).toEqual([ConnectionStatus.Closed, ConnectionStatus.Connecting, ConnectionStatus.Open])

    // Server never responds to close frame: abort() still transitions to Closed immediately
    ws.abort()
    expect(first.closedWith).toEqual([4000])
    expect(statuses.at(-1)).toBe(ConnectionStatus.Closed)

    // Reconnect opens a second socket; a late close on the abandoned first socket must be ignored
    ws.connect("wss://example.com/ws", ["xmpp"])
    const second = StubRawWebSocket.instances[1]
    second.simulateOpen()
    first.simulateClose()
    expect(statuses.at(-1)).toBe(ConnectionStatus.Open)
  })

  it("connect() detaches and closes any previous socket before replacing it", () => {
    vi.stubGlobal("WebSocket", StubRawWebSocket)
    const ws = new Websocket()
    const statuses: ConnectionStatus[] = []
    ws.connectionStatus$.subscribe((s) => statuses.push(s))

    ws.connect("wss://example.com/ws", ["xmpp"])
    const first = StubRawWebSocket.instances[0]
    first.simulateOpen()

    ws.connect("wss://example.com/ws", ["xmpp"])
    const second = StubRawWebSocket.instances[1]
    expect(first.closedWith).toEqual([1000])

    first.simulateClose()
    expect(statuses.at(-1)).toBe(ConnectionStatus.Connecting)

    second.simulateOpen()
    expect(statuses.at(-1)).toBe(ConnectionStatus.Open)
  })

  it("throws before logging on send() when closed and clears socket on onClose()", () => {
    vi.stubGlobal("WebSocket", StubRawWebSocket)
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {})
    try {
      const ws = new Websocket({ debug: true })
      expect(() => ws.send("<open/>")).toThrow("Socket is not open")
      expect(logSpy).not.toHaveBeenCalled()

      ws.connect("wss://example.com/ws", ["xmpp"])
      const socket = StubRawWebSocket.instances[0]
      socket.simulateOpen()
      socket.simulateClose()
      expect(ws.isOpen).toBe(false)
      expect(() => ws.send("<open/>")).toThrow("Socket is not open")
    } finally {
      logSpy.mockRestore()
    }
  })
})
