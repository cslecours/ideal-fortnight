export type Unsubscribe = () => void

/**
 * Typed listener set managing callback registration, safe snapshot iteration, and bulk cleanup.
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
    for (const listener of [...this.listeners]) {
      if (this.listeners.has(listener)) {
        listener(...args)
      }
    }
  }

  get size(): number {
    return this.listeners.size
  }

  clear(): void {
    this.listeners.clear()
  }
}
