import { describe, expect, it } from "vitest"
import {
  encodingMemoryRisk,
  exportPlan,
  previewRecipe,
  PREVIEW_MAX_DIMENSION,
  SAFE_MAX_DIMENSION,
} from "./memory-budget"
import { initialRecipe, outputSize, type Geometry } from "./recipe"

describe("encoding memory budget", () => {
  it("keeps original JPEG resolution and applies a disclosed AVIF reduction only when needed", () => {
    const source = { width: 7932, height: 5291 }
    const jpeg = initialRecipe("image/jpeg")
    expect(exportPlan(source, jpeg)).toMatchObject({
      recipe: jpeg,
      size: source,
      adjusted: false,
    })
    const avif = initialRecipe("image/avif")
    const plan = exportPlan(source, avif)
    expect(plan.adjusted).toBe(true)
    expect(plan.size.width).toBe(SAFE_MAX_DIMENSION)
    expect(encodingMemoryRisk(source, plan.recipe)).toBeNull()
    expect(avif.geometry.maxDimension).toBeNull()
  })

  it("keeps an explicit smaller export size", () => {
    const recipe = initialRecipe("image/avif")
    recipe.geometry = { ...recipe.geometry, maxDimension: 1280 }
    expect(exportPlan({ width: 7932, height: 5291 }, recipe)).toMatchObject({
      recipe,
      adjusted: false,
      size: { width: 1280 },
    })
  })

  it.each<Partial<Geometry>>([
    {},
    { rotate: 90 },
    { crop: { x: 25, y: 10, width: 50, height: 80 } },
    {
      rotate: 270,
      flipHorizontal: true,
      crop: { x: 10, y: 20, width: 70, height: 60 },
    },
    { resize: { width: 1200, height: 700, keepAspect: false } },
    { resize: { width: 16000, height: 16000, keepAspect: true } },
  ])(
    "maps preview framing without exceeding its pixel budget: %j",
    (geometry) => {
      const source = { width: 7932, height: 5291 }
      const preview = { width: 1536, height: 1025 }
      const recipe = initialRecipe("image/jpeg")
      recipe.geometry = { ...recipe.geometry, ...geometry }
      const requested = outputSize(source, recipe.geometry)
      const reduced = previewRecipe(source, preview, recipe)
      const size = outputSize(preview, reduced.geometry)
      expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(
        PREVIEW_MAX_DIMENSION
      )
      expect(
        Math.abs(size.width / size.height - requested.width / requested.height)
      ).toBeLessThan(0.01)
      expect(reduced.geometry.crop).toEqual(recipe.geometry.crop)
      expect(reduced.geometry.rotate).toBe(recipe.geometry.rotate)
      expect(reduced.encoding).toBe(recipe.encoding)
      if (Math.max(requested.width, requested.height) <= PREVIEW_MAX_DIMENSION)
        expect(size).toEqual(requested)
    }
  )

  it("guards large AVIF output and accepts an explicit size cap", () => {
    const source = { width: 7932, height: 5291 }
    const recipe = initialRecipe("image/avif")
    expect(encodingMemoryRisk(source, recipe)).toContain("AVIF")
    expect(
      encodingMemoryRisk(source, {
        ...recipe,
        geometry: { ...recipe.geometry, maxDimension: SAFE_MAX_DIMENSION },
      })
    ).toBeNull()
    expect(encodingMemoryRisk(source, initialRecipe("image/jpeg"))).toBeNull()
  })
  it("accounts for upscaling small originals", () => {
    const recipe = initialRecipe("image/avif")
    recipe.geometry = {
      ...recipe.geometry,
      resize: { width: 16000, height: 16000, keepAspect: false },
    }
    expect(
      encodingMemoryRisk({ width: 100, height: 100 }, recipe)
    ).not.toBeNull()
  })
})
