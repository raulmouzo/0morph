import type Vips from "wasm-vips"
import { errorMessage, isFatalEngineError } from "./engine-error"
import { encodingMemoryRisk, exportPlan, previewRecipe } from "./memory-budget"

import type {
  EngineCommand,
  EngineCommands,
  EngineRequest,
  EngineResponse,
  EnginePhase,
} from "./engine-protocol"
import {
  openImage,
  render,
  renderReference,
  type RenderResult,
  type VipsInstance,
} from "./pipeline"

// Served from public/ (see scripts/copy-wasm-vips.mjs) and loaded at runtime,
// so the bundler leaves wasm-vips and its .wasm files untouched.
const VIPS_SCRIPT_URL = "/vendor/wasm-vips/vips-es6.js"

type CommandResult<C extends EngineCommand> = {
  result: EngineCommands[C]["result"]
  transfer?: Transferable[]
}

type Handlers = {
  [C in EngineCommand]: (
    vips: VipsInstance,
    params: EngineCommands[C]["params"],
    onPhase: (phase: EnginePhase) => void
  ) => CommandResult<C>
}

const sources = new Map<
  string,
  ReturnType<typeof openImage> & { preview: boolean }
>()

function getSource(key: string) {
  const source = sources.get(key)
  if (!source) throw new Error(`No open image for key "${key}"`)
  return source
}

/** An ArrayBuffer holding exactly `bytes`, so it can be transferred. */
function ownBuffer(bytes: Uint8Array): ArrayBuffer {
  const { buffer, byteOffset, byteLength } = bytes
  if (
    buffer instanceof ArrayBuffer &&
    byteOffset === 0 &&
    byteLength === buffer.byteLength
  ) {
    return buffer
  }
  return bytes.slice().buffer
}

function transferable({ data, width, height }: RenderResult) {
  const buffer = ownBuffer(data)
  return { result: { data: buffer, width, height }, transfer: [buffer] }
}

const handlers: Handlers = {
  open(vips, { key, data, maxDimension }) {
    sources.get(key)?.image.delete()
    sources.delete(key)
    const source = openImage(vips, data, maxDimension)
    sources.set(key, { ...source, preview: maxDimension !== undefined })
    return {
      result: {
        ...source.info,
        previewWidth: source.image.width,
        previewHeight: source.image.height,
      },
    }
  },
  render(_vips, { key, recipe }, onPhase) {
    const source = getSource(key)
    const plan = exportPlan(source.info, recipe)
    const effective = source.preview
      ? previewRecipe(source.info, source.image, plan.recipe)
      : plan.recipe
    const risk = encodingMemoryRisk(source.image, effective)
    if (risk) throw new Error(risk)
    const output = transferable(
      render(source.image, effective, { preview: source.preview, onPhase })
    )
    return {
      ...output,
      result: { ...output.result, adjusted: !source.preview && plan.adjusted },
    }
  },
  reference(_vips, { key, geometry }) {
    const source = getSource(key)
    const recipe = {
      geometry,
      encoding: { format: "png" as const, quality: 100, stripMetadata: true },
    }
    const effective = source.preview
      ? previewRecipe(source.info, source.image, recipe)
      : recipe
    return transferable(renderReference(source.image, effective.geometry))
  },
  close(_vips, { key }) {
    sources.get(key)?.image.delete()
    sources.delete(key)
    return { result: null }
  },
}

async function loadVips(): Promise<VipsInstance> {
  const { default: createVips }: { default: typeof Vips } = await import(
    /* webpackIgnore: true */ VIPS_SCRIPT_URL
  )
  // Only the HEIF module (AVIF) is needed; JPEG XL and SVG are left out.
  return createVips({ dynamicLibraries: ["vips-heif.wasm"] })
}

const vipsReady = loadVips()

function debugMemory(
  vips: VipsInstance,
  command: EngineCommand,
  phase: string
) {
  if (process.env.NODE_ENV === "production") return
  // These optional diagnostics are absent from some wasm-vips builds.
  const runtime = vips as unknown as { HEAPU8?: Uint8Array }
  console.debug("Image engine memory", {
    command,
    phase,
    heapBytes: runtime.HEAPU8?.byteLength,
  })
}

function handle(vips: VipsInstance, request: EngineRequest) {
  // The request union guarantees params match the command; TypeScript can't
  // correlate the two through the lookup, hence the cast.
  const handler = handlers[request.command] as (
    vips: VipsInstance,
    params: EngineRequest["params"],
    onPhase: (phase: EnginePhase) => void
  ) => CommandResult<EngineCommand>
  const onPhase = (phase: EnginePhase) =>
    self.postMessage({ id: request.id, phase })
  if (request.command === "open") onPhase("decoding")
  return handler(vips, request.params, onPhase)
}

function respond(response: EngineResponse, transfer: Transferable[] = []) {
  self.postMessage(response, { transfer })
}

// Requests run strictly in arrival order, so a `close` can never overtake
// the `open` it belongs to.
let queue = Promise.resolve()
let broken = false

self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  const request = event.data
  queue = queue.then(async () => {
    if (broken) return
    let vips: VipsInstance | undefined
    try {
      vips = await vipsReady
      debugMemory(vips, request.command, "before")
      const { result, transfer } = handle(vips, request)
      debugMemory(vips, request.command, "after")
      respond({ id: request.id, ok: true, result }, transfer)
    } catch (error) {
      const fatal = !vips || isFatalEngineError(error)
      broken = fatal
      let detail = ""
      // Reading diagnostics can itself trap after a fatal runtime error.
      try {
        const diagnostics = vips as unknown as {
          Error?: { buffer?: () => string }
        }
        detail = errorMessage(diagnostics?.Error?.buffer?.(), "")
      } catch {}
      const context =
        request.command === "render"
          ? ` encoding to ${request.params.recipe.encoding.format.toUpperCase()}`
          : " processing this image"
      const message = fatal
        ? `The image engine failed${context}, possibly because it ran out of memory. Try a smaller image.`
        : errorMessage(error)
      if (process.env.NODE_ENV !== "production") {
        console.debug("Image engine failure", {
          command: request.command,
          fatal,
          detail,
        })
      }
      respond({
        id: request.id,
        ok: false,
        error: detail ? `${message} ${detail}` : message,
        fatal,
      })
    }
  })
})
