import { ListenerSet, type Unsubscribe } from "../events/ListenerSet.js"
import type { DiscoPlugin } from "./disco/DiscoPlugin.js"

export { ListenerSet, type Unsubscribe }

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
