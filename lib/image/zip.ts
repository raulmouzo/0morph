import { downloadZip } from "client-zip"

export async function createZip(
  files: { name: string; input: ArrayBuffer }[],
  signal: AbortSignal,
  onProgress: (bytes: number, total: number) => void
) {
  signal.throwIfAborted()
  const response = downloadZip(files, { metadata: files })
  const reader = response.body!.getReader()
  const total = Number(response.headers.get("Content-Length"))
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let bytes = 0
  const abort = () => {
    void reader.cancel(signal.reason)
  }
  signal.addEventListener("abort", abort, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const next = await reader.read()
      signal.throwIfAborted()
      if (next.done) break
      chunks.push(new Uint8Array(next.value))
      bytes += next.value.byteLength
      onProgress(bytes, total)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return new Blob(chunks, { type: "application/zip" })
  } finally {
    signal.removeEventListener("abort", abort)
    reader.releaseLock()
  }
}
