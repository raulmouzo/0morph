import type { ImageInfo } from "./pipeline"
import type { Geometry, ImageRecipe } from "./recipe"

export type RenderOutput = {
  data: ArrayBuffer
  width: number
  height: number
  adjusted?: boolean
}

export type EngineImageInfo = ImageInfo & {
  previewWidth: number
  previewHeight: number
}

/** Commands the image engine worker understands, with their payloads. */
export type EngineCommands = {
  /** Decodes an image and keeps it in the worker under `key`. */
  open: {
    params: { key: string; data: ArrayBuffer; maxDimension?: number }
    result: EngineImageInfo
  }
  /** Applies a recipe to an open image and returns the encoded file. */
  render: {
    params: { key: string; recipe: ImageRecipe }
    result: RenderOutput
  }
  /** Applies only the geometry, encoded losslessly for comparisons. */
  reference: {
    params: { key: string; geometry: Geometry }
    result: RenderOutput
  }
  /** Releases an image opened with `open`. */
  close: { params: { key: string }; result: null }
}

export type EngineCommand = keyof EngineCommands

export type EnginePhase = "decoding" | "processing" | "encoding"
export type EngineEvent = EngineResponse | { id: number; phase: EnginePhase }

export type EngineRequest = {
  [C in EngineCommand]: {
    id: number
    command: C
    params: EngineCommands[C]["params"]
  }
}[EngineCommand]

export type EngineResponse =
  | { id: number; ok: true; result: EngineCommands[EngineCommand]["result"] }
  | { id: number; ok: false; error: string; fatal?: boolean }
