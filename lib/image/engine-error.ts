/** Never expose opaque JavaScript object tags to the editor. */
export function errorMessage(
  error: unknown,
  fallback = "Couldn't process this image"
) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : ""
  return message && !/\[object\s[^\]]+\]/.test(message) ? message : fallback
}

/** A trapped WebAssembly runtime must never be reused. */
export function isFatalEngineError(error: unknown) {
  const tag = Object.prototype.toString.call(error)
  return (
    tag === "[object WebAssembly.Exception]" ||
    error instanceof WebAssembly.RuntimeError ||
    /unreachable|out of memory|memory access out of bounds|allocation failed/i.test(
      errorMessage(error, "")
    )
  )
}
