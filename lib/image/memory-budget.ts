import { outputSize, type ImageRecipe, type Size } from "./recipe"

export const SAFE_MAX_DIMENSION = 5000
export const PREVIEW_MAX_DIMENSION = 1536

// Leave space below the 2 GiB wasm heap for codecs, metadata and runtime state.
const ENCODING_BUDGET = 1.75 * 1024 ** 3

/** A conservative estimate, not a measured limit of any particular codec. */
export function encodingMemoryRisk(source: Size, recipe: ImageRecipe) {
  const size = outputSize(source, recipe.geometry)
  const bytesPerPixel = recipe.encoding.format === "avif" ? 48 : 16
  const estimated =
    source.width * source.height * 8 + size.width * size.height * bytesPerPixel
  if (estimated <= ENCODING_BUDGET) return null
  return `Encoding ${size.width} × ${size.height} to ${recipe.encoding.format.toUpperCase()} may exceed browser memory. Try a max dimension of ${SAFE_MAX_DIMENSION} px or a smaller image.`
}

/** Keeps the original resolution whenever the requested encode fits the budget. */
export function exportPlan(source: Size, recipe: ImageRecipe) {
  let effective = recipe
  let limit = SAFE_MAX_DIMENSION
  while (encodingMemoryRisk(source, effective) && limit >= 1) {
    effective = {
      ...recipe,
      geometry: {
        ...recipe.geometry,
        maxDimension: Math.min(recipe.geometry.maxDimension ?? limit, limit),
      },
    }
    limit = Math.floor(limit / 2)
  }
  return {
    recipe: effective,
    size: outputSize(source, effective.geometry),
    adjusted: effective !== recipe,
  }
}

/** Maps edits in original pixels onto the small source without changing the framing. */
export function previewRecipe(
  original: Size,
  preview: Size,
  recipe: ImageRecipe
): ImageRecipe {
  const target = outputSize(original, recipe.geometry)
  const scale = Math.min(
    1,
    Math.max(preview.width, preview.height) /
      Math.max(target.width, target.height),
    PREVIEW_MAX_DIMENSION / Math.max(target.width, target.height)
  )
  return {
    ...recipe,
    geometry: {
      ...recipe.geometry,
      resize: {
        width: Math.max(1, Math.round(target.width * scale)),
        height: Math.max(1, Math.round(target.height * scale)),
        keepAspect: false,
      },
      maxDimension: null,
    },
  }
}
