import { afterEach, describe, expect, it, vi } from "vitest"
import { ListenerSet } from "./ListenerSet"

describe("ListenerSet", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("delivers events in registration order and supports unsubscribe and clear", () => {
    const set = new ListenerSet<[string, number]>()
    const calls: string[] = []

    const unsub1 = set.add((label, n) => calls.push(`1:${label}:${n}`))
    set.add((label, n) => calls.push(`2:${label}:${n}`))

    expect(set.size).toBe(2)
    set.emit("a", 1)
    expect(calls).toEqual(["1:a:1", "2:a:1"])

    unsub1()
    expect(set.size).toBe(1)
    set.emit("b", 2)
    expect(calls).toEqual(["1:a:1", "2:a:1", "2:b:2"])

    set.clear()
    expect(set.size).toBe(0)
    set.emit("c", 3)
    expect(calls).toEqual(["1:a:1", "2:a:1", "2:b:2"])
  })

  it("uses snapshot semantics when listeners are added or removed during emit", () => {
    const set = new ListenerSet<[string]>()
    const calls: string[] = []

    let unsubSecond: (() => void) | undefined
    set.add((v) => {
      calls.push(`first:${v}`)
      unsubSecond?.()
      set.add((next) => calls.push(`added:${next}`))
    })
    unsubSecond = set.add((v) => {
      calls.push(`second:${v}`)
    })

    set.emit("one")
    expect(calls).toEqual(["first:one"])

    set.emit("two")
    expect(calls).toEqual(["first:one", "first:two", "added:two"])
  })

  it("isolates throwing listeners and reports errors via reportError when available", () => {
    const reportErrorMock = vi.fn()
    vi.stubGlobal("reportError", reportErrorMock)

    const set = new ListenerSet<[string]>()
    const calls: string[] = []
    const err1 = new Error("listener 1 failed")
    const err2 = new Error("listener 2 failed")

    set.add((v) => {
      calls.push(`before:${v}`)
    })
    set.add(() => {
      throw err1
    })
    set.add((v) => {
      calls.push(`middle:${v}`)
    })
    set.add(() => {
      throw err2
    })
    set.add((v) => {
      calls.push(`after:${v}`)
    })

    expect(() => set.emit("ev")).not.toThrow()
    expect(calls).toEqual(["before:ev", "middle:ev", "after:ev"])
    expect(reportErrorMock).toHaveBeenCalledTimes(2)
    expect(reportErrorMock).toHaveBeenNthCalledWith(1, err1)
    expect(reportErrorMock).toHaveBeenNthCalledWith(2, err2)
  })

  it("falls back to rethrowing in a microtask when reportError is unavailable", () => {
    vi.stubGlobal("reportError", undefined)
    const queued: Array<() => void> = []
    vi.stubGlobal("queueMicrotask", (cb: () => void) => {
      queued.push(cb)
    })

    const set = new ListenerSet<[string]>()
    const calls: string[] = []
    const boom = new Error("boom")

    set.add(() => {
      throw boom
    })
    set.add((v) => {
      calls.push(`still-ran:${v}`)
    })

    expect(() => set.emit("ok")).not.toThrow()
    expect(calls).toEqual(["still-ran:ok"])
    expect(queued).toHaveLength(1)
    expect(() => queued[0]()).toThrow(boom)
  })
})
