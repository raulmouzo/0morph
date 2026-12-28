import { describe, expect, it } from "vitest"

import {
  openImage,
  openSource,
  readInfo,
  render,
  renderReference,
} from "./pipeline"
import {
  flipGeometry,
  IDENTITY_GEOMETRY,
  OUTPUT_FORMATS,
  rotateGeometry,
  type Encoding,
  type Geometry,
  type ImageRecipe,
} from "./recipe"
import { loadVips, readSample, SAMPLES } from "./test-utils"
import { previewRecipe } from "./memory-budget"

const LOADERS = {
  jpeg: "jpegload_buffer",
  png: "pngload_buffer",
  webp: "webpload_buffer",
  avif: "heifload_buffer",
} as const

const recipe = (
  encoding: Partial<Encoding> = {},
  geometry: Partial<Geometry> = {}
): ImageRecipe => ({
  geometry: { ...IDENTITY_GEOMETRY, ...geometry },
  encoding: { format: "webp", quality: 80, stripMetadata: true, ...encoding },
})

describe("openSource", () => {
  it("keeps crop and rotation aligned between a proxy and an original export", async () => {
    const vips = await loadVips()
    const width = 160,
      height = 120
    const pixels = Uint8Array.from(
      { length: width * height },
      (_, i) => (i % width) + Math.floor(i / width) / 2
    )
    const original = vips.Image.newFromMemory(
      pixels,
      width,
      height,
      1,
      vips.BandFormat.uchar
    )
    const reduced = openImage(vips, original.pngsaveBuffer(), 80)
    const edits = recipe(
      { format: "png" },
      {
        rotate: 90,
        flipHorizontal: true,
        crop: { x: 25, y: 25, width: 50, height: 50 },
        resize: { width: 24, height: 16, keepAspect: false },
      }
    )
    const fullOutput = render(original, edits)
    const proxyOutput = render(
      reduced.image,
      previewRecipe(reduced.info, reduced.image, edits),
      { preview: true }
    )
    const full = vips.Image.newFromBuffer(fullOutput.data)
    const proxy = vips.Image.newFromBuffer(proxyOutput.data)
    try {
      expect({ width: proxy.width, height: proxy.height }).toEqual({
        width: full.width,
        height: full.height,
      })
      for (const [x, y] of [
        [3, 3],
        [12, 8],
        [20, 12],
      ]) {
        expect(
          Math.abs(full.getpoint(x, y)[0] - proxy.getpoint(x, y)[0])
        ).toBeLessThanOrEqual(2)
      }
    } finally {
      full.delete()
      proxy.delete()
      reduced.image.delete()
      original.delete()
    }
  })
  it.each(SAMPLES)(
    "retains original metadata but only small decoded pixels for %s",
    async (name) => {
      const vips = await loadVips()
      const bytes = await readSample(name)
      const original = openSource(vips, bytes)
      const reduced = openImage(vips, bytes, 64)
      try {
        expect(reduced.info).toEqual(readInfo(original))
        expect(
          Math.max(reduced.image.width, reduced.image.height)
        ).toBeLessThanOrEqual(64)
        expect(original.width).toBeGreaterThan(reduced.image.width)
      } finally {
        original.delete()
        reduced.image.delete()
      }
    }
  )
  it.each(SAMPLES)("decodes %s", async (name) => {
    const vips = await loadVips()
    const source = openSource(vips, await readSample(name))
    const info = readInfo(source)
    source.delete()

    expect(info.width).toBeGreaterThan(0)
    expect(info.height).toBeGreaterThan(0)
  })

  it("rejects data that isn't an image", async () => {
    const vips = await loadVips()
    expect(() => openSource(vips, new TextEncoder().encode("nope"))).toThrow()
  })
})

describe("render", () => {
  it.each(OUTPUT_FORMATS)("encodes to %s", async (format) => {
    const vips = await loadVips()
    const source = openSource(vips, await readSample("database-shelf.avif"))
    const output = render(source, recipe({ format }))
    const decoded = vips.Image.newFromBuffer(output.data)

    expect(decoded.getString("vips-loader")).toBe(LOADERS[format])
    expect([decoded.width, decoded.height]).toEqual([576, 720])
    expect([output.width, output.height]).toEqual([576, 720])
    decoded.delete()
    source.delete()
  })

  it("produces smaller files at lower quality", async () => {
    const vips = await loadVips()
    const source = openSource(vips, await readSample("cameraman-wide.jpg"))
    const high = render(source, recipe({ quality: 90 })).data.byteLength
    const low = render(source, recipe({ quality: 30 })).data.byteLength
    source.delete()

    expect(low).toBeLessThan(high)
  })

  it("flattens transparency onto white for JPEG", async () => {
    const vips = await loadVips()
    const transparent = vips.Image.black(8, 8, { bands: 4 })
      .copy({ interpretation: "srgb" })
      .cast("uchar")
    const output = render(transparent, recipe({ format: "jpeg" }))
    const decoded = vips.Image.newFromBuffer(output.data)

    expect(decoded.bands).toBe(3)
    expect(decoded.getpoint(4, 4).every((value) => value > 250)).toBe(true)
    decoded.delete()
    transparent.delete()
  })

  it.each([
    [{ resize: { width: 400, height: 400, keepAspect: true } }, [400, 200]],
    [{ resize: { width: 300, height: 500, keepAspect: false } }, [300, 500]],
    [{ maxDimension: 1280 }, [1280, 640]],
    [{ rotate: 90 as const, maxDimension: 1280 }, [640, 1280]],
  ])("resizes with %j to %j", async (changes, expected) => {
    const vips = await loadVips()
    const source = openSource(vips, await readSample("cameraman-wide.jpg"))
    const output = render(source, recipe({}, changes))
    const decoded = vips.Image.newFromBuffer(output.data)

    expect([output.width, output.height]).toEqual(expected)
    expect([decoded.width, decoded.height]).toEqual(expected)
    decoded.delete()
    source.delete()
  })

  it("keeps transparency when resizing", async () => {
    const vips = await loadVips()
    const transparent = vips.Image.black(64, 64, { bands: 4 })
      .copy({ interpretation: "srgb" })
      .cast("uchar")
    const resize = { width: 16, height: 16, keepAspect: true }
    const output = render(transparent, recipe({ format: "png" }, { resize }))
    const decoded = vips.Image.newFromBuffer(output.data)

    expect([decoded.width, decoded.height, decoded.bands]).toEqual([16, 16, 4])
    expect(decoded.getpoint(8, 8)[3]).toBe(0)
    decoded.delete()
    transparent.delete()
  })

  it("rotates the output dimensions", async () => {
    const vips = await loadVips()
    const source = openSource(vips, await readSample("cameraman-wide.jpg"))
    const output = render(source, recipe({}, { rotate: 90 }))
    source.delete()

    expect([output.width, output.height]).toEqual([800, 1600])
  })
})

describe("metadata", () => {
  // A JPEG with an EXIF tag and a Display P3 profile; orange in sRGB.
  async function photoWithMetadata() {
    const vips = await loadVips()
    const srgb = vips.Image.black(16, 16, { bands: 3 })
      .add([200, 100, 50])
      .cast("uchar")
      .copy({ interpretation: "srgb" })
    const p3 = srgb.iccTransform("p3", { input_profile: "srgb" })
    p3.setString("exif-ifd0-Artist", "Someone")
    const jpeg = p3.jpegsaveBuffer({ Q: 95 })
    srgb.delete()
    p3.delete()
    return openSource(vips, jpeg)
  }

  it.each(OUTPUT_FORMATS)(
    "strips EXIF and ICC from %s, converting to sRGB",
    async (format) => {
      const vips = await loadVips()
      const source = await photoWithMetadata()
      expect(readInfo(source)).toMatchObject({ hasExif: true, hasIcc: true })

      const output = render(source, recipe({ format, quality: 100 }))
      const decoded = vips.Image.newFromBuffer(output.data)

      expect(readInfo(decoded)).toMatchObject({ hasExif: false, hasIcc: false })
      const [r, g, b] = decoded.getpoint(8, 8)
      expect(Math.abs(r - 200)).toBeLessThanOrEqual(6)
      expect(Math.abs(g - 100)).toBeLessThanOrEqual(6)
      expect(Math.abs(b - 50)).toBeLessThanOrEqual(6)
      decoded.delete()
      source.delete()
    }
  )

  it("keeps metadata when asked to", async () => {
    const vips = await loadVips()
    const source = await photoWithMetadata()
    const output = render(source, recipe({ stripMetadata: false }))
    const decoded = vips.Image.newFromBuffer(output.data)

    expect(readInfo(decoded)).toMatchObject({ hasExif: true, hasIcc: true })
    decoded.delete()
    source.delete()
  })
})

describe("renderReference geometry", () => {
  // 3×2 image whose pixel values are their reading order:
  // 1 2 3
  // 4 5 6
  async function pixelsAfter(geometry: Geometry) {
    const vips = await loadVips()
    const pixels = new Uint8Array([1, 2, 3, 4, 5, 6])
    const source = vips.Image.newFromMemory(
      pixels,
      3,
      2,
      1,
      vips.BandFormat.uchar
    )
    const output = renderReference(source, geometry)
    const decoded = vips.Image.newFromBuffer(output.data)
    const rows = Array.from({ length: decoded.height }, (_, y) =>
      Array.from({ length: decoded.width }, (_, x) => decoded.getpoint(x, y)[0])
    )
    decoded.delete()
    source.delete()
    return rows
  }

  const geometry = (changes: Partial<Geometry>) => ({
    ...IDENTITY_GEOMETRY,
    ...changes,
  })

  it("rotates clockwise", async () => {
    expect(await pixelsAfter(geometry({ rotate: 90 }))).toEqual([
      [4, 1],
      [5, 2],
      [6, 3],
    ])
  })

  it("flips both axes", async () => {
    expect(await pixelsAfter(geometry({ flipHorizontal: true }))).toEqual([
      [3, 2, 1],
      [6, 5, 4],
    ])
    expect(await pixelsAfter(geometry({ flipVertical: true }))).toEqual([
      [4, 5, 6],
      [1, 2, 3],
    ])
  })

  it("rotating after a flip rotates the mirrored image", async () => {
    const mirrored = flipGeometry(IDENTITY_GEOMETRY, "horizontal")
    const rotated = rotateGeometry(mirrored, "clockwise")

    // The mirror [[3,2,1],[6,5,4]] turned 90° clockwise.
    expect(await pixelsAfter(rotated)).toEqual([
      [6, 3],
      [5, 2],
      [4, 1],
    ])
  })

  // Middle and right column of the top row: [[2, 3]].
  const topRight = { x: 100 / 3, y: 0, width: 200 / 3, height: 50 }

  it("crops", async () => {
    expect(await pixelsAfter(geometry({ crop: topRight }))).toEqual([[2, 3]])
  })

  it("rotating after a crop rotates the cropped image", async () => {
    const cropped = geometry({ crop: topRight })
    expect(await pixelsAfter(rotateGeometry(cropped, "clockwise"))).toEqual([
      [2],
      [3],
    ])
    expect(
      await pixelsAfter(rotateGeometry(cropped, "counterclockwise"))
    ).toEqual([[3], [2]])
  })

  it("flipping after a crop flips the cropped image", async () => {
    const cropped = geometry({ crop: topRight })
    expect(await pixelsAfter(flipGeometry(cropped, "horizontal"))).toEqual([
      [3, 2],
    ])
  })

  it("four rotations return to the start", async () => {
    let current = flipGeometry(IDENTITY_GEOMETRY, "vertical")
    for (let i = 0; i < 4; i++) current = rotateGeometry(current, "clockwise")

    expect(current).toEqual(flipGeometry(IDENTITY_GEOMETRY, "vertical"))
  })
})
