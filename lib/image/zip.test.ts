import { describe, expect, it } from "vitest"

import { createZip } from "./zip"

describe("createZip", () => {
  const files = [
    { name: "a.png", input: new Uint8Array([1, 2, 3]).buffer },
    { name: "b.png", input: new Uint8Array([4, 5]).buffer },
  ]

  it("reports real archive bytes and builds a ZIP", async () => {
    const progress: number[] = []
    let total = 0
    const zip = await createZip(
      files,
      new AbortController().signal,
      (bytes, length) => {
        progress.push(bytes)
        total = length
      }
    )
    expect(zip.size).toBe(total)
    expect(progress.at(-1)).toBe(total)
    expect(progress.length).toBeGreaterThan(1)
    expect(new Uint8Array(await zip.arrayBuffer()).slice(0, 4)).toEqual(
      new Uint8Array([80, 75, 3, 4])
    )
  })

  it("stops during ZIP creation", async () => {
    const controller = new AbortController()
    let updates = 0
    await expect(
      createZip(files, controller.signal, () => {
        updates++
        controller.abort()
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(updates).toBe(1)
  })

  it("rejects before creating an already cancelled ZIP", async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      createZip(files, controller.signal, () => {})
    ).rejects.toMatchObject({ name: "AbortError" })
  })
})
