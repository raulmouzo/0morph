import { describe, expect, it } from "vitest"

import {
  applyCrop,
  flipGeometry,
  transformRecipe,
  type GeometryTransform,
  cropPixels,
  IDENTITY_GEOMETRY,
  initialRecipe,
  isOptimizedForWeb,
  optimizeForWeb,
  outputSize,
  rotateGeometry,
  type Geometry,
  sameGeometry,
} from "./recipe"

const geometry = (changes: Partial<Geometry>): Geometry => ({
  ...IDENTITY_GEOMETRY,
  ...changes,
})

const source = { width: 1600, height: 800 }

describe("outputSize", () => {
  it("keeps the source size without edits", () => {
    expect(outputSize(source, IDENTITY_GEOMETRY)).toEqual(source)
  })

  it("swaps dimensions for quarter turns", () => {
    expect(outputSize(source, geometry({ rotate: 90 }))).toEqual({
      width: 800,
      height: 1600,
    })
  })

  it("fits inside the resize box when keeping the aspect ratio", () => {
    const resize = { width: 400, height: 400, keepAspect: true }
    expect(outputSize(source, geometry({ resize }))).toEqual({
      width: 400,
      height: 200,
    })
  })

  it("stretches to the exact size otherwise", () => {
    const resize = { width: 400, height: 400, keepAspect: false }
    expect(outputSize(source, geometry({ resize }))).toEqual({
      width: 400,
      height: 400,
    })
  })

  it("limits the longest side", () => {
    expect(outputSize(source, geometry({ maxDimension: 1280 }))).toEqual({
      width: 1280,
      height: 640,
    })
  })

  it("never enlarges to reach the max dimension", () => {
    expect(outputSize(source, geometry({ maxDimension: 3840 }))).toEqual(source)
  })

  it("applies the max dimension after resizing", () => {
    const resize = { width: 3200, height: 1600, keepAspect: true }
    expect(
      outputSize(source, geometry({ resize, maxDimension: 1920 }))
    ).toEqual({ width: 1920, height: 960 })
  })
})

describe("rotateGeometry", () => {
  it("turns the resize box with the image", () => {
    const resize = { width: 400, height: 200, keepAspect: false }
    const rotated = rotateGeometry(geometry({ resize }), "clockwise")

    expect(rotated.resize).toEqual({
      width: 200,
      height: 400,
      keepAspect: false,
    })
    expect(outputSize(source, rotated)).toEqual({ width: 200, height: 400 })
  })
})

describe("cropPixels", () => {
  it("converts percentages to whole pixels inside the image", () => {
    expect(cropPixels(source, { x: 25, y: 10, width: 50, height: 80 })).toEqual(
      { left: 400, top: 80, width: 800, height: 640 }
    )
  })

  it("never leaves the image or collapses to zero", () => {
    expect(
      cropPixels(source, { x: 99.99, y: 99.99, width: 5, height: 0.001 })
    ).toEqual({ left: 1599, top: 799, width: 1, height: 1 })
  })
})

describe("applyCrop", () => {
  it("drops a crop that covers the whole image", () => {
    const full = { x: 0, y: 0, width: 100, height: 100 }
    expect(applyCrop(IDENTITY_GEOMETRY, full, source).crop).toBeNull()
  })

  it("keeps a proportional resize's width for the new framing", () => {
    const resize = { width: 800, height: 400, keepAspect: true }
    const square = { x: 25, y: 0, width: 50, height: 100 }
    const next = applyCrop(geometry({ resize }), square, source)

    expect(next.resize).toEqual({ width: 800, height: 800, keepAspect: true })
    expect(outputSize(source, next)).toEqual({ width: 800, height: 800 })
  })
})

describe("optimizeForWeb", () => {
  it("switches to WebP 80, max 1920px, without metadata", () => {
    const recipe = initialRecipe("image/png")
    recipe.encoding.stripMetadata = false
    const optimized = optimizeForWeb(recipe)

    expect(optimized.encoding).toEqual({
      format: "webp",
      quality: 80,
      stripMetadata: true,
    })
    expect(optimized.geometry.maxDimension).toBe(1920)
    expect(isOptimizedForWeb(recipe)).toBe(false)
    expect(isOptimizedForWeb(optimized)).toBe(true)
  })

  it("keeps other edits and a stricter max dimension", () => {
    const recipe = initialRecipe("image/jpeg")
    recipe.geometry = geometry({ rotate: 90, maxDimension: 1280 })
    const optimized = optimizeForWeb(recipe)

    expect(optimized.geometry).toEqual(
      geometry({ rotate: 90, maxDimension: 1280 })
    )
  })
})

describe("sameGeometry", () => {
  it("compares geometries by value", () => {
    const rotated = { ...IDENTITY_GEOMETRY, rotate: 90 as const }
    expect(sameGeometry(IDENTITY_GEOMETRY, { ...IDENTITY_GEOMETRY })).toBe(true)
    expect(sameGeometry(IDENTITY_GEOMETRY, rotated)).toBe(false)
  })
})

describe("transformRecipe", () => {
  const recipes = [
    {
      ...initialRecipe("image/jpeg"),
      geometry: geometry({
        rotate: 90,
        flipHorizontal: true,
        crop: { x: 10, y: 20, width: 30, height: 40 },
        resize: { width: 400, height: 200, keepAspect: true },
        maxDimension: 1280,
      }),
    },
    {
      ...initialRecipe("image/png"),
      geometry: geometry({
        rotate: 270,
        flipVertical: true,
        crop: { x: 5, y: 15, width: 50, height: 60 },
        resize: { width: 150, height: 300, keepAspect: false },
        maxDimension: 2560,
      }),
    },
  ]

  it.each<{
    name: string
    transform: GeometryTransform
    expected: Partial<Geometry>[]
  }>([
    {
      name: "clockwise rotation",
      transform: (g) => rotateGeometry(g, "clockwise"),
      expected: [
        {
          rotate: 180,
          flipHorizontal: false,
          flipVertical: true,
          crop: { x: 40, y: 10, width: 40, height: 30 },
          resize: { width: 200, height: 400, keepAspect: true },
        },
        {
          rotate: 0,
          flipHorizontal: true,
          flipVertical: false,
          crop: { x: 25, y: 5, width: 60, height: 50 },
          resize: { width: 300, height: 150, keepAspect: false },
        },
      ],
    },
    {
      name: "counterclockwise rotation",
      transform: (g) => rotateGeometry(g, "counterclockwise"),
      expected: [
        {
          rotate: 0,
          flipHorizontal: false,
          flipVertical: true,
          crop: { x: 20, y: 60, width: 40, height: 30 },
          resize: { width: 200, height: 400, keepAspect: true },
        },
        {
          rotate: 180,
          flipHorizontal: true,
          flipVertical: false,
          crop: { x: 15, y: 45, width: 60, height: 50 },
          resize: { width: 300, height: 150, keepAspect: false },
        },
      ],
    },
    {
      name: "horizontal flip",
      transform: (g) => flipGeometry(g, "horizontal"),
      expected: [
        {
          flipHorizontal: false,
          crop: { x: 60, y: 20, width: 30, height: 40 },
        },
        { flipHorizontal: true, crop: { x: 45, y: 15, width: 50, height: 60 } },
      ],
    },
    {
      name: "vertical flip",
      transform: (g) => flipGeometry(g, "vertical"),
      expected: [
        { flipVertical: true, crop: { x: 10, y: 40, width: 30, height: 40 } },
        { flipVertical: false, crop: { x: 5, y: 25, width: 50, height: 60 } },
      ],
    },
  ])(
    "applies $name to each recipe's own geometry",
    ({ transform, expected }) => {
      const before = structuredClone(recipes)
      const transformed = recipes.map((recipe) =>
        transformRecipe(recipe, transform)
      )
      transformed.forEach((recipe, i) => {
        expect(recipe.geometry).toEqual({
          ...before[i].geometry,
          ...expected[i],
        })
        expect(recipe.encoding).toBe(recipes[i].encoding)
      })
      expect(recipes).toEqual(before)
    }
  )
})
