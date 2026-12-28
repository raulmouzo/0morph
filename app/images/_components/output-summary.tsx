import { Download, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button, buttonVariants } from "@/components/ui/button"
import { renderBatch, type BatchResult } from "@/lib/image/batch"
import { errorMessage } from "@/lib/image/engine-error"
import { formatBytes, formatSizeChange } from "@/lib/image/format"
import { exportPlan } from "@/lib/image/memory-budget"
import type { ImageInfo } from "@/lib/image/pipeline"
import type { ImageRecipe } from "@/lib/image/recipe"
import { cn } from "@/lib/utils"
import { SettingsSection } from "./settings-section"

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right text-foreground">{value}</dd>
    </div>
  )
}

type Exported = {
  file: File
  recipe: ImageRecipe
  result: Extract<BatchResult, { ok: true }>
  url: string
}

/** Downloads are encoded from the original, independently of the small preview. */
export function OutputSummary({
  file,
  info,
  recipe,
  error,
  downloadLabel = "Download",
}: {
  file: File
  info: ImageInfo | null
  recipe: ImageRecipe
  error: string | null
  downloadLabel?: string
}) {
  const [exported, setExported] = useState<Exported | null>(null)
  const [running, setRunning] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const abortRef = useRef<AbortController>(null)
  useEffect(() => () => abortRef.current?.abort(), [])
  const url = exported?.url
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url]
  )

  const current =
    exported?.file === file && exported.recipe === recipe ? exported : null
  const plan = info ? exportPlan(info, recipe) : null
  const size = current?.result.data.byteLength

  async function download() {
    const controller = new AbortController()
    abortRef.current = controller
    setRunning(true)
    setFailure(null)
    try {
      const [result] = await renderBatch([{ file, recipe }], {
        signal: controller.signal,
      })
      controller.signal.throwIfAborted()
      if (!result.ok) throw new Error(result.error)
      const blob = new Blob([result.data])
      const nextUrl = URL.createObjectURL(blob)
      setExported({ file, recipe, result, url: nextUrl })
      const link = document.createElement("a")
      link.href = nextUrl
      link.download = result.name
      link.click()
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorMessage(error))
    } finally {
      if (!controller.signal.aborted) setRunning(false)
    }
  }

  return (
    <SettingsSection title="Result">
      <dl className="flex flex-col gap-1 font-mono text-xs" aria-live="polite">
        <Row label="Before" value={formatBytes(file.size)} />
        <Row
          label="After"
          value={
            size !== undefined
              ? `${formatBytes(size)} (${formatSizeChange(file.size, size)})`
              : "Available after export"
          }
        />
        <Row
          label="Dimensions"
          value={
            plan ? `${plan.size.width} × ${plan.size.height}` : "Reading image…"
          }
        />
      </dl>
      {(failure || error) && (
        <p role="alert" className="font-mono text-xs text-destructive">
          {failure ? "Couldn't export" : "Couldn't preview"} ·{" "}
          {failure || error}
        </p>
      )}
      {running ? (
        <Button size="lg" className="w-full" disabled>
          <Loader2 className="animate-spin" aria-hidden />
          Exporting original…
        </Button>
      ) : current ? (
        <a
          href={current.url}
          download={current.result.name}
          className={cn(buttonVariants({ size: "lg" }), "w-full")}
        >
          <Download aria-hidden />
          Save again
        </a>
      ) : (
        <Button
          size="lg"
          className="w-full"
          onClick={download}
          disabled={!info}
        >
          <Download aria-hidden />
          {downloadLabel}
        </Button>
      )}
    </SettingsSection>
  )
}
