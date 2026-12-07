import { ListenerSet, type Unsubscribe } from "../events/ListenerSet.js"
import { ConnectionStatus } from "./websocket.models.js"

export interface WebsocketOptions {
  /** Log raw WebSocket frames and lifecycle events to the console (default: false). */
  debug?: boolean
}

export class Websocket {
  private socket: WebSocket | undefined
  public debug: boolean

  private _status: ConnectionStatus = ConnectionStatus.Closed
  private messageListeners = new ListenerSet<[string]>()
  private outgoingMessageListeners = new ListenerSet<[string | Blob | BufferSource]>()
  private errorListeners = new ListenerSet<[unknown]>()
  private connectionStatusListeners = new ListenerSet<[ConnectionStatus]>()

  constructor(options: WebsocketOptions = {}) {
    this.debug = options.debug ?? false
  }

  public get status(): ConnectionStatus {
    return this._status
  }

  public onConnectionStatusChange(callback: (status: ConnectionStatus) => void): Unsubscribe {
    const unsubscribe = this.connectionStatusListeners.add(callback)
    callback(this._status)
    return unsubscribe
  }

  public onOutgoingMessage(callback: (data: string | Blob | BufferSource) => void): Unsubscribe {
    return this.outgoingMessageListeners.add(callback)
  }

  public onMessage(callback: (data: string) => void): Unsubscribe {
    return this.messageListeners.add(callback)
  }

  public onError(callback: (error: unknown) => void): Unsubscribe {
    return this.errorListeners.add(callback)
  }

  public get isOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN
  }

  private setStatus(status: ConnectionStatus) {
    this._status = status
    this.connectionStatusListeners.emit(status)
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
    this.setStatus(ConnectionStatus.Connecting)
    const socket = new WebSocket(url, protocols)
    socket.onopen = (ev) => this.handleOpen(ev)
    socket.onclose = (ev) => this.handleClose(ev)
    socket.onerror = (ev) => this.handleError(ev)
    socket.onmessage = (ev) => this.handleMessage(ev)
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
    if (this._status !== ConnectionStatus.Closed) {
      this.logDebug("\u001b[33m", "ABORT")
      this.setStatus(ConnectionStatus.Closed)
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
    this.outgoingMessageListeners.emit(data)
  }

  private handleMessage(ev: MessageEvent<string>): void {
    this.logDebug("\u001b[36m", "⬇ Recv", ev.data)
    this.messageListeners.emit(ev.data)
  }

  private handleError(ev: Event): void {
    this.logDebug("\u001b[31m", "ERROR")
    this.setStatus(ConnectionStatus.Failed)
    this.errorListeners.emit(ev)
  }

  private handleClose(_ev: CloseEvent): void {
    this.socket = undefined
    this.logDebug("\u001b[33m", "CLOSE")
    this.setStatus(ConnectionStatus.Closed)
  }

  private handleOpen(_ev: Event): void {
    this.logDebug("\u001b[32m", "OPEN")
    this.setStatus(ConnectionStatus.Open)
  }
}
