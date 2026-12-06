import { BehaviorSubject, Subject } from "rxjs"
import { ConnectionStatus } from "./websocket.models"

export interface WebsocketOptions {
  /** Log raw WebSocket frames and lifecycle events to the console (default: false). */
  debug?: boolean
}

export class Websocket {
  private socket: WebSocket | undefined
  public debug: boolean

  private _messageSubject = new Subject<string>()
  private _outgoingMessagesSubject = new Subject<string | Blob | BufferSource>()
  private _errorSubject = new Subject<unknown>()
  private _connectionStatusSubject = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.Closed)

  constructor(options: WebsocketOptions = {}) {
    this.debug = options.debug ?? false
  }

  public get connectionStatus$() {
    return this._connectionStatusSubject.asObservable()
  }

  public get outgoingMessages$() {
    return this._outgoingMessagesSubject.asObservable()
  }

  public get message$() {
    return this._messageSubject.asObservable()
  }

  public get error$() {
    return this._errorSubject.asObservable()
  }

  public get isOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN
  }

  private detachSocket(socket: WebSocket | undefined) {
    if (!socket) {
      return
    }
    socket.onopen = null
    socket.onclose = null
    socket.onerror = null
    socket.onmessage = null
  }

  connect(url: string | URL, protocols: string[]) {
    if (this.socket) {
      const previous = this.socket
      this.socket = undefined
      this.detachSocket(previous)
      try {
        previous.close(1000)
      } catch {
        // Ignore close errors on an already-closed or invalid socket
      }
    }
    this._connectionStatusSubject.next(ConnectionStatus.Connecting)
    const socket = new WebSocket(url, protocols)
    socket.onopen = (ev) => this.onOpen(ev)
    socket.onclose = (ev) => this.onClose(ev)
    socket.onerror = (ev) => this.onError(ev)
    socket.onmessage = (ev) => this.onMessage(ev)
    this.socket = socket
  }

  close(code = 1000) {
    this.socket?.close(code)
  }

  /**
   * Immediately abandon the active WebSocket without waiting for the RFC 6455 close
   * handshake to finish (essential when the peer or network stops responding).
   */
  abort(code = 4000) {
    const socket = this.socket
    this.socket = undefined
    if (socket) {
      this.detachSocket(socket)
      try {
        socket.close(code)
      } catch {
        // Ignore close errors if the socket is already closing or closed
      }
    }
    if (this._connectionStatusSubject.value !== ConnectionStatus.Closed) {
      this.logDebug("\u001b[33m", "ABORT")
      this._connectionStatusSubject.next(ConnectionStatus.Closed)
    }
  }

  private logDebug(colorCode: string, label: string, payload?: unknown) {
    if (!this.debug) {
      return
    }
    const prefix = `${colorCode}${label.padEnd(20)}\u001b[0m`
    if (payload !== undefined) {
      console.log(prefix, payload, "\n")
    } else {
      console.log(prefix, "\n")
    }
  }

  send(data: string | Blob | BufferSource) {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      throw new Error("Socket is not open")
    }
    this.logDebug("\u001b[32m", "⬆ Send", data)
    this.socket.send(data)
    this._outgoingMessagesSubject.next(data)
  }

  onMessage(ev: MessageEvent<string>): void {
    this.logDebug("\u001b[36m", "⬇ Recv", ev.data)
    this._messageSubject.next(ev.data)
  }

  onError(ev: Event): void {
    this.logDebug("\u001b[31m", "ERROR")
    this._connectionStatusSubject.next(ConnectionStatus.Failed)
    this._errorSubject.next(ev)
  }

  onClose(_ev: CloseEvent): void {
    this.socket = undefined
    this.logDebug("\u001b[33m", "CLOSE")
    this._connectionStatusSubject.next(ConnectionStatus.Closed)
  }

  onOpen(_ev: Event): void {
    this.logDebug("\u001b[32m", "OPEN")
    this._connectionStatusSubject.next(ConnectionStatus.Open)
  }
}
