import { useEffect, useRef, useState } from "react"

import type { Asset } from "@/components/asset-provider"
import type { EngineImage } from "./use-engine-image"

export type ImportStatus =
  | { status: "queued" | "decoding" | "ready" }
  | { status: "error"; message: string }

export function useImportStatus(
  assets: Asset[],
  activeId: string,
  image: EngineImage
) {
  const completed = useRef(new Map<string, ImportStatus>())
  const [statuses, setStatuses] = useState<Record<string, ImportStatus>>({})

  useEffect(() => {
    if (image.status === "loading") return
    const status: ImportStatus =
      image.status === "error"
        ? { status: "error", message: image.message }
        : { status: "ready" }
    completed.current.set(activeId, status)
    setStatuses((current) => ({ ...current, [activeId]: status }))
  }, [activeId, image])

  useEffect(() => {
    let active = true
    let decoder: HTMLImageElement | null = null
    const ids = new Set(assets.map((asset) => asset.id))
    for (const id of completed.current.keys()) {
      if (!ids.has(id)) completed.current.delete(id)
    }
    setStatuses(
      Object.fromEntries(
        assets.map((asset) => [
          asset.id,
          completed.current.get(asset.id) ?? { status: "queued" },
        ])
      )
    )
    const publish = (id: string, status: ImportStatus) => {
      if (active) setStatuses((current) => ({ ...current, [id]: status }))
    }
    const ordered = [...assets].sort(
      (a, b) => Number(b.id === activeId) - Number(a.id === activeId)
    )
    void (async () => {
      for (const asset of ordered) {
        if (!active) break
        if (completed.current.has(asset.id)) continue
        publish(asset.id, { status: "decoding" })
        decoder = new Image()
        decoder.src = asset.previewUrl
        try {
          await decoder.decode()
          if (!active) break
          if (completed.current.has(asset.id)) continue
          const result: ImportStatus = { status: "ready" }
          completed.current.set(asset.id, result)
          publish(asset.id, result)
        } catch {
          if (!active) break
          if (completed.current.has(asset.id)) continue
          const result: ImportStatus = {
            status: "error",
            message:
              "Browser preview unavailable. Select this file to try the image engine.",
          }
          completed.current.set(asset.id, result)
          publish(asset.id, result)
        } finally {
          decoder.removeAttribute("src")
        }
      }
    })()
    return () => {
      active = false
      decoder?.removeAttribute("src")
    }
  }, [assets, activeId])

  return Object.fromEntries(
    assets.map((asset) => {
      let status = completed.current.get(asset.id) ?? statuses[asset.id]
      if (asset.id === activeId) {
        status =
          image.status === "loading"
            ? { status: "decoding" }
            : image.status === "error"
              ? { status: "error", message: image.message }
              : { status: "ready" }
      }
      return [asset.id, status ?? { status: "queued" }]
    })
  ) as Record<string, ImportStatus>
}
