import type { DiscoPlugin } from "./disco/DiscoPlugin"

export type Unsubscribe = () => void

/**
 * Typed listener set managing callback registration, iteration, and bulk cleanup.
 */
export class ListenerSet<Args extends unknown[]> {
  private listeners = new Set<(...args: Args) => void>()

  add(listener: (...args: Args) => void): Unsubscribe {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  emit(...args: Args): void {
    for (const listener of this.listeners) {
      listener(...args)
    }
  }

  get size(): number {
    return this.listeners.size
  }

  clear(): void {
    this.listeners.clear()
  }
}

/**
 * Shared lifecycle base class for XMPP plugins, centralizing cleanup registration,
 * ref-counted Disco feature advertisement, and idempotent `dispose()`.
 */
export abstract class BaseXMPPPlugin {
  private cleanups: Unsubscribe[] = []
  private disposed = false

  protected addCleanup(cleanup: Unsubscribe): void {
    this.cleanups.push(cleanup)
  }

  protected registerDiscoFeature(disco: DiscoPlugin | undefined, feature: string): void {
    if (disco) {
      this.addCleanup(disco.registerFeature(feature))
    }
  }

  /** Subclass hook invoked during `dispose()` after registered cleanups have run. */
  protected onDispose(): void {}

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    for (const cleanup of this.cleanups) {
      cleanup()
    }
    this.cleanups = []
    this.onDispose()
  }
}
