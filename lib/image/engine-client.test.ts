import { afterEach, describe, expect, it, vi } from "vitest"
import { ImageEngine } from "./engine-client"
import type { EngineRequest, EngineResponse } from "./engine-protocol"
import { initialRecipe } from "./recipe"

class TestWorker extends EventTarget {
  static instances: TestWorker[] = []
  requests: EngineRequest[] = []
  terminated = false
  respond: (request: EngineRequest) => Partial<EngineResponse> = () => ({
    ok: true,
    result: null,
  })
  constructor() {
    super()
    TestWorker.instances.push(this)
  }
  postMessage(request: EngineRequest, options: StructuredSerializeOptions) {
    const copy = structuredClone(request, options)
    this.requests.push(copy)
    queueMicrotask(() =>
      this.dispatchEvent(
        new MessageEvent("message", {
          data: { id: copy.id, ...this.respond(copy) },
        })
      )
    )
  }
  terminate() {
    this.terminated = true
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  TestWorker.instances = []
})

function engine() {
  vi.stubGlobal("Worker", TestWorker)
  return new ImageEngine()
}

describe("engine recovery", () => {
  it("keeps a request pending while phase events arrive", async () => {
    const client = engine()
    await client.call("open", { key: "photo", data: new ArrayBuffer(1) })
    const worker = TestWorker.instances[0]
    const onPhase = vi.fn()
    worker.respond = (request) => {
      for (const phase of ["processing", "encoding"]) {
        worker.dispatchEvent(
          new MessageEvent("message", { data: { id: request.id, phase } })
        )
      }
      return {
        ok: true,
        result: { data: new ArrayBuffer(2), width: 1, height: 2 },
      }
    }
    const result = await client.call(
      "render",
      { key: "photo", recipe: initialRecipe("image/png") },
      [],
      onPhase
    )
    expect(onPhase.mock.calls).toEqual([["processing"], ["encoding"]])
    expect(result.height).toBe(2)
    client.dispose()
  })

  it("retries a failed open with intact bytes after the first transfer", async () => {
    const client = engine()
    const original = TestWorker.prototype.postMessage
    vi.spyOn(TestWorker.prototype, "postMessage").mockImplementationOnce(
      function (this: TestWorker, request, options) {
        this.respond = () => ({
          ok: false,
          fatal: true,
          error: "Runtime failed",
        })
        original.call(this, request, options)
      }
    )
    await client.call("open", {
      key: "photo",
      data: new Uint8Array([5, 6]).buffer,
      maxDimension: 1536,
    })
    const request = TestWorker.instances[1].requests[0]
    if (request.command !== "open") throw new Error("Expected open")
    expect([...new Uint8Array(request.params.data)]).toEqual([5, 6])
    expect(request.params.maxDimension).toBe(1536)
    expect(TestWorker.instances[0].terminated).toBe(true)
    client.dispose()
    vi.restoreAllMocks()
  })

  it("restores transferred sources, retries a fatal render once, and preserves queued requests", async () => {
    const client = engine()
    await client.call("open", {
      key: "photo",
      data: new Uint8Array([1, 2, 3]).buffer,
    })
    const first = TestWorker.instances[0]
    first.respond = () => ({ ok: false, fatal: true, error: "Runtime failed" })
    const recipe = initialRecipe("image/jpeg")
    await Promise.all([
      client.call("render", { key: "photo", recipe }),
      client.call("reference", { key: "photo", geometry: recipe.geometry }),
    ])
    expect(first.terminated).toBe(true)
    const second = TestWorker.instances[1]
    expect(second.requests.map((r) => r.command)).toEqual([
      "open",
      "render",
      "reference",
    ])
    const opened = second.requests[0]
    if (opened.command !== "open") throw new Error("Expected open")
    expect([...new Uint8Array(opened.params.data)]).toEqual([1, 2, 3])
    client.dispose()
  })

  it("does not retry ordinary image errors", async () => {
    const client = engine()
    await client.call("open", { key: "photo", data: new ArrayBuffer(1) })
    TestWorker.instances[0].respond = () => ({
      ok: false,
      error: "Unsupported image",
    })
    await expect(
      client.call("render", {
        key: "photo",
        recipe: initialRecipe("image/jpeg"),
      })
    ).rejects.toThrow("Unsupported image")
    expect(TestWorker.instances).toHaveLength(1)
    client.dispose()
  })

  it("limits recovery to one retry and starts fresh on a later call", async () => {
    const client = engine()
    await client.call("open", { key: "photo", data: new ArrayBuffer(1) })
    const original = TestWorker.prototype.postMessage
    vi.spyOn(TestWorker.prototype, "postMessage").mockImplementation(function (
      this: TestWorker,
      request,
      options
    ) {
      this.respond = () => ({ ok: false, fatal: true, error: "Out of memory" })
      original.call(this, request, options)
    })
    await expect(
      client.call("render", {
        key: "photo",
        recipe: initialRecipe("image/jpeg"),
      })
    ).rejects.toThrow("Out of memory")
    expect(TestWorker.instances).toHaveLength(2)
    expect(TestWorker.instances.every((w) => w.terminated)).toBe(true)
    vi.restoreAllMocks()
    await client.call("reference", {
      key: "photo",
      geometry: initialRecipe("image/jpeg").geometry,
    })
    expect(TestWorker.instances).toHaveLength(3)
    client.dispose()
  })

  it("recovers from worker error events and releases closed sources", async () => {
    const client = engine()
    await client.call("open", { key: "photo", data: new ArrayBuffer(1) })
    await client.call("close", { key: "photo" })
    TestWorker.instances[0].dispatchEvent(new Event("error"))
    await client.call("open", { key: "next", data: new ArrayBuffer(2) })
    expect(TestWorker.instances[1].requests.map((r) => r.params.key)).toEqual([
      "next",
    ])
    client.dispose()
    await expect(
      client.call("open", { key: "late", data: new ArrayBuffer(1) })
    ).rejects.toThrow("closed")
  })
})
