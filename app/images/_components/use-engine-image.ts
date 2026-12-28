import { useEffect, useState } from "react"

import { getImageEngine } from "@/lib/image/engine-client"
import { errorMessage } from "@/lib/image/engine-error"
import type { EngineImageInfo } from "@/lib/image/engine-protocol"
import { PREVIEW_MAX_DIMENSION } from "@/lib/image/memory-budget"

export type EngineImage =
  | { status: "loading" }
  | { status: "ready"; key: string; info: EngineImageInfo }
  | { status: "error"; message: string }

const LOADING: EngineImage = { status: "loading" }

/** Lets the canvas show the browser-decoded original while the worker opens it. */
export function useNativeImageSize(url: string) {
  const [size, setSize] = useState<{
    url: string
    width: number
    height: number
  } | null>(null)
  useEffect(() => {
    let active = true
    const image = new Image()
    image.onload = () => {
      if (active)
        setSize({ url, width: image.naturalWidth, height: image.naturalHeight })
    }
    image.src = url
    return () => {
      active = false
      image.onload = null
      image.src = ""
    }
  }, [url])
  return size?.url === url ? size : null
}

/**
 * Opens `file` in the image engine and releases it when the file changes or
 * the component unmounts.
 */
export function useEngineImage(file: File): EngineImage {
  const [state, setState] = useState<{ file: File; image: EngineImage }>()

  useEffect(() => {
    const engine = getImageEngine()
    const key = crypto.randomUUID()
    let active = true

    const opened = file
      .arrayBuffer()
      .then((data) =>
        engine.call(
          "open",
          { key, data, maxDimension: PREVIEW_MAX_DIMENSION },
          [data]
        )
      )
      .then((info) => {
        if (active) setState({ file, image: { status: "ready", key, info } })
      })
      .catch((error: unknown) => {
        const message = errorMessage(error, "Couldn't read this image")
        if (active) setState({ file, image: { status: "error", message } })
      })

    return () => {
      active = false
      // Wait for `open` so the image is released even if it was still loading.
      void opened.finally(() => engine.call("close", { key }).catch(() => {}))
    }
  }, [file])

  return state?.file === file ? state.image : LOADING
}
