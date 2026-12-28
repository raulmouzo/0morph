import { downloadZip } from "client-zip"
import { FolderDown, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button, buttonVariants } from "@/components/ui/button"
import { renderBatch, type BatchJob } from "@/lib/image/batch"
import { errorMessage } from "@/lib/image/engine-error"
import { formatBytes, formatSizeChange } from "@/lib/image/format"
import { cn } from "@/lib/utils"

const ZIP_NAME = "0morph-images.zip"

type ExportState =
  | { status: "idle" }
  | { status: "running"; done: number; total: number }
  | {
      status: "done"
      jobs: BatchJob[]
      url: string | null
      zipSize: number
      originalSize: number
      outputSize: number
      adjusted: number
      failed: { name: string; error: string }[]
    }
  | { status: "error"; message: string }

function saveFile(url: string, name: string) {
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
}

/** Renders every image with its recipe and downloads them as a ZIP. */
export function BatchExport({
  jobs,
  shared,
}: {
  jobs: BatchJob[]
  /** Whether every job uses the same settings (only changes the wording). */
  shared: boolean
}) {
  const [state, setState] = useState<ExportState>({ status: "idle" })
  const abortRef = useRef<AbortController>(null)

  // Stop the batch if the editor goes away mid-way.
  useEffect(() => () => abortRef.current?.abort(), [])

  const url = state.status === "done" ? state.url : null
  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [url])

  async function run() {
    const controller = new AbortController()
    abortRef.current = controller
    setState({ status: "running", done: 0, total: jobs.length })
    try {
      const results = await renderBatch(jobs, {
        signal: controller.signal,
        onProgress: (done) =>
          setState({ status: "running", done, total: jobs.length }),
      })
      const rendered = results.filter((result) => result.ok)
      const zip = rendered.length
        ? await downloadZip(
            rendered.map(({ name, data }) => ({ name, input: data }))
          ).blob()
        : null
      controller.signal.throwIfAborted()
      const zipUrl = zip ? URL.createObjectURL(zip) : null
      setState({
        status: "done",
        jobs,
        url: zipUrl,
        zipSize: zip?.size ?? 0,
        originalSize: rendered.reduce((sum, r) => sum + r.file.size, 0),
        outputSize: rendered.reduce((sum, r) => sum + r.data.byteLength, 0),
        adjusted: rendered.filter((r) => r.adjusted).length,
        failed: results
          .filter((r) => !r.ok)
          .map((r) => ({ name: r.file.name, error: r.error })),
      })
      if (zipUrl) saveFile(zipUrl, ZIP_NAME)
    } catch (error) {
      if (controller.signal.aborted) {
        setState({ status: "idle" })
      } else {
        const message = errorMessage(error, "Couldn't export these images")
        setState({ status: "error", message })
      }
    }
  }

  const current = state.status === "done" ? state : null

  return (
    <>
      {state.status === "running" ? (
        <div className="flex flex-col gap-2">
          <div
            role="progressbar"
            aria-label="Exporting images"
            aria-valuemin={0}
            aria-valuemax={state.total}
            aria-valuenow={state.done}
            className="h-1 w-full overflow-hidden rounded-full bg-foreground/15"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${(state.done / state.total) * 100}%` }}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" aria-hidden />
              {state.done} / {state.total}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => abortRef.current?.abort()}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <Button variant="outline" size="lg" className="w-full" onClick={run}>
            <FolderDown aria-hidden />
            Download all {jobs.length} as ZIP
          </Button>
          <p className="text-center font-mono text-[0.65rem] text-muted-foreground">
            {shared ? "Same settings for all" : "Each with its own settings"}
          </p>
        </div>
      )}

      {current && (
        <div
          className="flex flex-col gap-2 font-mono text-xs"
          aria-live="polite"
        >
          {current.jobs !== jobs && (
            <p className="text-muted-foreground">
              Last export · settings have since changed
            </p>
          )}
          {current.url ? (
            <p className="text-muted-foreground">
              {formatBytes(current.originalSize)} →{" "}
              <span className="text-foreground">
                {formatBytes(current.outputSize)}
              </span>{" "}
              <span
                className={
                  current.outputSize <= current.originalSize
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-destructive"
                }
              >
                ({formatSizeChange(current.originalSize, current.outputSize)})
              </span>
            </p>
          ) : (
            <p className="text-muted-foreground">No images were exported.</p>
          )}
          {current.failed.length > 0 && (
            <ul role="alert" className="text-destructive">
              {current.failed.map(({ name, error }) => (
                <li key={name}>
                  Couldn&apos;t process {name}: {error}
                </li>
              ))}
            </ul>
          )}
          {current.adjusted > 0 && (
            <p className="text-muted-foreground">
              {current.adjusted}{" "}
              {current.adjusted === 1 ? "image was" : "images were"} reduced to
              fit browser memory. Original files are kept.
            </p>
          )}
          {current.url && (
            <a
              href={current.url}
              download={ZIP_NAME}
              className={cn(
                buttonVariants({ variant: "link", size: "sm" }),
                "self-start px-0"
              )}
            >
              Save the ZIP again ({formatBytes(current.zipSize)})
            </a>
          )}
        </div>
      )}

      {state.status === "error" && (
        <p role="alert" className="font-mono text-xs text-destructive">
          Export failed · {state.message}
        </p>
      )}
    </>
  )
}
