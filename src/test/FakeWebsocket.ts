import { ListenerSet, type Unsubscribe } from "../lib/events/ListenerSet"
import { ConnectionStatus } from "../lib/websocket/websocket.models"

export interface FakeWebsocketOptions {
  initialStatus?: ConnectionStatus
  asyncConnect?: boolean
  throwOnClosedSend?: boolean
}

export class FakeWebsocket {
  private _status: ConnectionStatus
  private statusListeners = new ListenerSet<[ConnectionStatus]>()
  private messageListeners = new ListenerSet<[string]>()
  private readonly asyncConnect: boolean
  private readonly throwOnClosedSend: boolean

  public sent: string[] = []
  public closedCount = 0
  public abortedCount = 0
  public connectCount = 0
  public openOnConnect = true
  public failOnConnect = false
  public onSend?: (xml: string) => void

  constructor(options: FakeWebsocketOptions = {}) {
    this._status = options.initialStatus ?? ConnectionStatus.Open
    this.asyncConnect = options.asyncConnect ?? false
    this.throwOnClosedSend = options.throwOnClosedSend ?? false
  }

  get status(): ConnectionStatus {
    return this._status
  }

  get isOpen(): boolean {
    return this._status === ConnectionStatus.Open
  }

  onConnectionStatusChange(callback: (status: ConnectionStatus) => void): Unsubscribe {
    const unsub = this.statusListeners.add(callback)
    callback(this._status)
    return unsub
  }

  onMessage(callback: (data: string) => void): Unsubscribe {
    return this.messageListeners.add(callback)
  }

  private setStatus(status: ConnectionStatus) {
    this._status = status
    this.statusListeners.emit(status)
  }

  connect(_url?: string | URL, _protocols?: string[]) {
    this.connectCount++
    if (!this.asyncConnect) {
      this.setStatus(this.failOnConnect ? ConnectionStatus.Failed : ConnectionStatus.Open)
      return
    }
    this.setStatus(ConnectionStatus.Connecting)
    queueMicrotask(() => {
      if (this.failOnConnect) {
        this.setStatus(ConnectionStatus.Failed)
      } else if (this.openOnConnect) {
        this.setStatus(ConnectionStatus.Open)
      }
    })
  }

  send(data: string) {
    if (this.throwOnClosedSend && !this.isOpen) {
      throw new Error("Socket is not open")
    }
    this.sent.push(data)
    this.onSend?.(data)
  }

  close() {
    this.closedCount++
    if (this._status !== ConnectionStatus.Closed) {
      this.setStatus(ConnectionStatus.Closed)
    }
  }

  abort() {
    this.abortedCount++
    if (this._status !== ConnectionStatus.Closed) {
      this.setStatus(ConnectionStatus.Closed)
    }
  }

  dropConnection() {
    this.setStatus(ConnectionStatus.Closed)
  }

  receive(xml: string) {
    this.messageListeners.emit(xml)
  }
}
