import { ImageEngine } from "./engine-client"
import { errorMessage } from "./engine-error"
import { outputFileName } from "./format"
import type { ImageRecipe } from "./recipe"

export type BatchResult =
  | {
      ok: true
      file: File
      name: string
      data: ArrayBuffer
      width: number
      height: number
      adjusted?: boolean
    }
  | { ok: false; file: File; name: string; error: string }

/**
 * Makes every name unique by appending " (2)", " (3)"… before the extension,
 * like a file manager would.
 */
export function uniqueNames(names: string[]) {
  const used = new Set<string>()
  return names.map((name) => {
    let candidate = name
    const dot = name.lastIndexOf(".")
    const base = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ""
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      candidate = `${base} (${n})${extension}`
    }
    used.add(candidate.toLowerCase())
    return candidate
  })
}

/** One image of a batch and the edits to render it with. */
export type BatchJob = { file: File; recipe: ImageRecipe }

export type BatchStatus = {
  index: number
  phase: "decoding" | "processing" | "encoding" | "done"
  result?: BatchResult
}

/**
 * Renders files sequentially in disposable runtimes so neither accumulated
 * codec memory nor a fatal batch error can break the preview engine.
 */
export async function renderBatch(
  jobs: BatchJob[],
  {
    signal,
    onProgress,
    onStatus,
    createEngine = () => new ImageEngine(),
  }: {
    signal?: AbortSignal
    onProgress?: (done: number) => void
    onStatus?: (status: BatchStatus) => void
    createEngine?: () => ImageEngine
  } = {}
): Promise<BatchResult[]> {
  const names = uniqueNames(
    jobs.map(({ file, recipe }) =>
      outputFileName(file.name, recipe.encoding.format)
    )
  )
  const results: BatchResult[] = []

  for (const [index, { file, recipe }] of jobs.entries()) {
    signal?.throwIfAborted()
    const name = names[index]
    const key = crypto.randomUUID()
    const engine = createEngine()
    const abort = () => engine.dispose()
    signal?.addEventListener("abort", abort, { once: true })
    onStatus?.({ index, phase: "decoding" })
    try {
      const data = await file.arrayBuffer()
      await engine.call("open", { key, data }, [data])
      const output = await engine.call("render", { key, recipe }, [], (phase) =>
        onStatus?.({ index, phase })
      )
      results.push({ ok: true, file, name, ...output })
    } catch (error) {
      signal?.throwIfAborted()
      const message = errorMessage(error)
      results.push({ ok: false, file, name, error: message })
    } finally {
      signal?.removeEventListener("abort", abort)
      engine.dispose()
    }
    signal?.throwIfAborted()
    onProgress?.(index + 1)
    onStatus?.({ index, phase: "done", result: results[index] })
  }

  return results
}
