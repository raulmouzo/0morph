import type {
  EngineCommand,
  EngineCommands,
  EngineRequest,
  EngineResponse,
  EngineEvent,
  EnginePhase,
} from "./engine-protocol"
import { errorMessage } from "./engine-error"

type Success = EngineResponse & { ok: true }
type Pending = {
  resolve: (response: Success) => void
  reject: (error: Error) => void
  onPhase?: (phase: EnginePhase) => void
}
class FatalEngineError extends Error {}

/** Serializes requests and restores compressed sources after a runtime crash. */
export class ImageEngine {
  #worker: Worker | null = null
  #nextId = 1
  #pending = new Map<number, Pending>()
  #sources = new Map<string, { blob: Blob; maxDimension?: number }>()
  #queue: Promise<unknown> = Promise.resolve()
  #disposed = false

  #discard(error: Error) {
    this.#worker?.terminate()
    this.#worker = null
    for (const pending of this.#pending.values()) pending.reject(error)
    this.#pending.clear()
  }

  #start() {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), {
      type: "module",
      name: "image-engine",
    })
    this.#worker = worker
    worker.addEventListener("message", (event: MessageEvent<EngineEvent>) => {
      if (worker !== this.#worker) return
      const response = event.data
      if ("phase" in response) {
        this.#pending.get(response.id)?.onPhase?.(response.phase)
        return
      }
      if (!response.ok && response.fatal) {
        this.#discard(new FatalEngineError(errorMessage(response.error)))
        return
      }
      const pending = this.#pending.get(response.id)
      if (!pending) return
      this.#pending.delete(response.id)
      if (response.ok) pending.resolve(response)
      else pending.reject(new Error(errorMessage(response.error)))
    })
    const failed = () => {
      if (worker === this.#worker) {
        this.#discard(
          new FatalEngineError(
            "The image engine stopped unexpectedly. Try a smaller image."
          )
        )
      }
    }
    worker.addEventListener("error", failed)
    worker.addEventListener("messageerror", failed)
  }

  #send<C extends EngineCommand>(
    command: C,
    params: EngineCommands[C]["params"],
    transfer: Transferable[] = [],
    onPhase?: (phase: EnginePhase) => void
  ) {
    const id = this.#nextId++
    return new Promise<Success>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, onPhase })
      try {
        this.#worker!.postMessage({ id, command, params } as EngineRequest, {
          transfer,
        })
      } catch (error) {
        this.#pending.delete(id)
        reject(error)
      }
    })
  }

  async #ready() {
    if (this.#disposed) throw new Error("The image engine has been closed")
    if (this.#worker) return
    this.#start()
    for (const [key, source] of this.#sources) {
      const data = await source.blob.arrayBuffer()
      if (this.#disposed) throw new Error("The image engine has been closed")
      await this.#send(
        "open",
        { key, data, maxDimension: source.maxDimension },
        [data]
      )
    }
  }

  call<C extends EngineCommand>(
    command: C,
    params: EngineCommands[C]["params"],
    transfer: Transferable[] = [],
    onPhase?: (phase: EnginePhase) => void
  ): Promise<EngineCommands[C]["result"]> {
    // Keep compressed bytes before transferring their buffer to the worker.
    const source =
      command === "open"
        ? new Blob([(params as EngineCommands["open"]["params"]).data])
        : null
    const run = async () => {
      const key = params.key
      if (command === "close") {
        this.#sources.delete(key)
        if (!this.#worker) return null as EngineCommands[C]["result"]
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await this.#ready()
          let payload = params
          let transfers = transfer
          if (source) {
            const data = await source.arrayBuffer()
            payload = { ...params, data } as EngineCommands[C]["params"]
            transfers = [data]
          }
          if (this.#disposed)
            throw new Error("The image engine has been closed")
          const response = await this.#send(
            command,
            payload,
            transfers,
            onPhase
          )
          if (source)
            this.#sources.set(key, {
              blob: source,
              maxDimension: (params as EngineCommands["open"]["params"])
                .maxDimension,
            })
          return response.result as EngineCommands[C]["result"]
        } catch (error) {
          if (
            !(error instanceof FatalEngineError) ||
            attempt === 1 ||
            command === "close"
          )
            throw error
        }
      }
      throw new Error("Couldn't restart the image engine")
    }
    const result = this.#queue.then(run)
    this.#queue = result.catch(() => {})
    return result
  }

  /** Releases the runtime immediately, including an encode still in progress. */
  dispose() {
    this.#disposed = true
    this.#sources.clear()
    this.#discard(new Error("The image engine has been closed"))
  }
}

let engine: ImageEngine | null = null

/** The preview engine is shared; batch exports own separate engines. */
export function getImageEngine() {
  engine ??= new ImageEngine()
  return engine
}
