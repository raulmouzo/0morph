import { describe, expect, it, vi } from "vitest"

import { renderBatch, uniqueNames } from "./batch"
import type { ImageEngine } from "./engine-client"
import { initialRecipe, type ImageRecipe } from "./recipe"

describe("uniqueNames", () => {
  it("numbers repeated names before the extension", () => {
    expect(
      uniqueNames(["a.webp", "b.webp", "a.webp", "A.webp", "a.webp"])
    ).toEqual(["a.webp", "b.webp", "a (2).webp", "A (3).webp", "a (4).webp"])
  })

  it("handles names without an extension", () => {
    expect(uniqueNames(["photo", "photo"])).toEqual(["photo", "photo (2)"])
  })

  it("doesn't collide with a name that already has a number", () => {
    expect(uniqueNames(["a (2).png", "a.png", "a.png"])).toEqual([
      "a (2).png",
      "a.png",
      "a (3).png",
    ])
  })
})

describe("renderBatch", () => {
  it("reports phases and failure reasons while keeping later files usable", async () => {
    const statuses: string[] = []
    let index = 0
    const results = await renderBatch(
      ["bad.png", "good.png"].map((name) => ({
        file: new File(["x"], name),
        recipe: initialRecipe("image/png"),
      })),
      {
        onStatus: ({ index, phase, result }) =>
          statuses.push(
            `${index}:${phase}${result && !result.ok ? `:${result.error}` : ""}`
          ),
        createEngine: () => {
          const current = index++
          return {
            dispose: () => {},
            call: async (
              command: string,
              _params: unknown,
              _transfer: unknown,
              onPhase?: (phase: string) => void
            ) => {
              if (!current && command === "open")
                throw new Error("Unreadable image")
              if (command === "render") {
                onPhase?.("processing")
                onPhase?.("encoding")
                return { data: new ArrayBuffer(1), width: 1, height: 1 }
              }
              return null
            },
          } as unknown as ImageEngine
        },
      }
    )
    expect(statuses).toEqual([
      "0:decoding",
      "0:done:Unreadable image",
      "1:decoding",
      "1:processing",
      "1:encoding",
      "1:done",
    ])
    expect(results.map((result) => result.ok)).toEqual([false, true])
  })

  it("disposes failed runtimes and continues with a fresh engine for the next file", async () => {
    const instances: { dispose: ReturnType<typeof vi.fn> }[] = []
    const results = await renderBatch(
      ["a.jpg", "b.jpg"].map((name) => ({
        file: new File(["x"], name),
        recipe: initialRecipe("image/jpeg"),
      })),
      {
        createEngine: () => {
          const index = instances.length
          const instance = {
            dispose: vi.fn(),
            call: vi.fn(async (command: string) => {
              if (command === "render") {
                if (!index)
                  throw { [Symbol.toStringTag]: "WebAssembly.Exception" }
                return { data: new ArrayBuffer(1), width: 1, height: 1 }
              }
            }),
          }
          instances.push(instance)
          return instance as unknown as ImageEngine
        },
      }
    )
    expect(results.map((r) => r.ok)).toEqual([false, true])
    expect(results[0]).toMatchObject({ error: "Couldn't process this image" })
    expect(instances).toHaveLength(2)
    for (const instance of instances)
      expect(instance.dispose).toHaveBeenCalledOnce()
  })

  it("terminates an in-progress export when cancelled and starts no more workers", async () => {
    const controller = new AbortController()
    let rejectRender: (error: Error) => void = () => {}
    const disposed = vi.fn(() => rejectRender(new Error("closed")))
    const started = Promise.withResolvers<void>()
    const createEngine = vi.fn(
      () =>
        ({
          dispose: disposed,
          call: async (command: string) => {
            if (command === "render") {
              return new Promise((_resolve, reject) => {
                rejectRender = reject
                started.resolve()
              })
            }
          },
        }) as unknown as ImageEngine
    )
    const result = renderBatch(
      ["a.jpg", "b.jpg"].map((name) => ({
        file: new File(["x"], name),
        recipe: initialRecipe("image/jpeg"),
      })),
      { signal: controller.signal, createEngine }
    )
    await started.promise
    controller.abort()
    await expect(result).rejects.toThrow()
    expect(disposed).toHaveBeenCalled()
    expect(createEngine).toHaveBeenCalledOnce()
  })

  it("renders each file with its own recipe", async () => {
    const rendered: ImageRecipe[] = []
    const engine = {
      call: async (command: string, params: { recipe?: ImageRecipe }) => {
        if (command === "render") {
          rendered.push(params.recipe!)
          return { data: new ArrayBuffer(1), width: 1, height: 1 }
        }
        return null
      },
      dispose: () => {},
    } as unknown as ImageEngine
    const png = initialRecipe("image/png")
    const jpeg = initialRecipe("image/jpeg")

    const results = await renderBatch(
      [
        { file: new File(["a"], "a.png", { type: "image/png" }), recipe: png },
        {
          file: new File(["b"], "b.jpg", { type: "image/jpeg" }),
          recipe: jpeg,
        },
      ],
      { createEngine: () => engine }
    )

    expect(rendered).toEqual([png, jpeg])
    expect(results.map((result) => result.name)).toEqual(["a.png", "b.jpg"])
  })
})
