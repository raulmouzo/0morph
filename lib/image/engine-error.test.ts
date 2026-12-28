import { describe, expect, it } from "vitest"
import { errorMessage, isFatalEngineError } from "./engine-error"

describe("engine errors", () => {
  it("hides opaque object tags and preserves useful messages", () => {
    for (const value of [
      {},
      null,
      "[object WebAssembly.Exception]",
      new Error("[object Object]"),
    ]) {
      expect(errorMessage(value)).toBe("Couldn't process this image")
    }
    expect(errorMessage(new Error("Invalid JPEG"))).toBe("Invalid JPEG")
  })
  it("recognizes traps and WebAssembly exception objects", () => {
    expect(
      isFatalEngineError(new WebAssembly.RuntimeError("unreachable"))
    ).toBe(true)
    expect(
      isFatalEngineError({ [Symbol.toStringTag]: "WebAssembly.Exception" })
    ).toBe(true)
    expect(isFatalEngineError(new Error("out of memory"))).toBe(true)
    expect(isFatalEngineError(new Error("Invalid JPEG"))).toBe(false)
  })
})
