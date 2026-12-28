import { FolderDown, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button, buttonVariants } from "@/components/ui/button"
import {
  renderBatch,
  type BatchJob,
  type BatchResult,
  type BatchStatus,
} from "@/lib/image/batch"
import { formatBytes, formatSizeChange } from "@/lib/image/format"
import { createZip } from "@/lib/image/zip"

const ZIP_NAME = "0morph-images.zip"
const phases = {
  decoding: "Decoding",
  processing: "Processing",
  encoding: "Encoding",
  done: "Done",
  zipping: "Creating ZIP",
}

type ExportState = {
  status: "running" | "done" | "cancelled" | "error"
  jobs: BatchJob[]
  results: BatchResult[]
  index: number
  phase: BatchStatus["phase"] | "zipping"
  started: number
  completedAt?: number
  zipProgress?: number
  url?: string
  zipSize?: number
  message?: string
}

function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export function BatchExport({
  jobs,
  shared,
}: {
  jobs: BatchJob[]
  shared: boolean
}) {
  const [state, setState] = useState<ExportState | null>(null)
  const [now, setNow] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const running = state?.status === "running"
  useEffect(() => () => abortRef.current?.abort(), [])
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])

  const url = state?.url
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url]
  )
  const completed = state?.results.length ?? 0
  const count = state?.jobs.length ?? jobs.length
  useEffect(() => {
    if (!running) return
    const previous = document.title
    document.title = `(${completed}/${count}) Exporting… · 0morph`
    return () => {
      document.title = previous
    }
  }, [running, completed, count])

  async function run() {
    if (running) return
    const controller = new AbortController()
    abortRef.current = controller
    const snapshot = jobs.map(({ file, recipe }) => ({
      file,
      recipe: structuredClone(recipe),
    }))
    const started = Date.now()
    setNow(started)
    setState({
      status: "running",
      jobs: snapshot,
      results: [],
      index: 0,
      phase: "decoding",
      started,
    })
    const update = (patch: Partial<ExportState>) => {
      if (!controller.signal.aborted)
        setState((current) => current && { ...current, ...patch })
    }
    try {
      const results = await renderBatch(snapshot, {
        signal: controller.signal,
        onStatus: ({ index, phase, result }) => {
          if (controller.signal.aborted) return
          setState(
            (current) =>
              current && {
                ...current,
                index,
                phase,
                results: result
                  ? [...current.results, result]
                  : current.results,
                completedAt: result ? Date.now() : current.completedAt,
              }
          )
        },
      })
      controller.signal.throwIfAborted()
      const rendered = results.filter((result) => result.ok)
      update({ results, phase: "zipping" })
      let zip: Blob | null = null
      if (rendered.length) {
        zip = await createZip(
          rendered.map(({ name, data }) => ({ name, input: data })),
          controller.signal,
          (bytes, total) =>
            update({ zipProgress: total ? bytes / total : undefined })
        )
      }
      controller.signal.throwIfAborted()
      update({
        status: "done",
        url: zip ? URL.createObjectURL(zip) : undefined,
        zipSize: zip?.size,
        completedAt: Date.now(),
      })
    } catch (error) {
      setState(
        (current) =>
          current && {
            ...current,
            status: controller.signal.aborted ? "cancelled" : "error",
            message: controller.signal.aborted
              ? undefined
              : error instanceof Error
                ? error.message
                : String(error),
            completedAt: Date.now(),
          }
      )
    }
  }

  const elapsed = state
    ? Math.max(
        0,
        (running
          ? Math.max(now, state.started)
          : (state.completedAt ?? state.started)) - state.started
      )
    : 0
  const estimate =
    state && completed > 0 && completed < count && state.completedAt
      ? Math.max(
          0,
          ((state.completedAt - state.started) / completed) * count - elapsed
        )
      : null
  const successes = state?.results.filter((result) => result.ok) ?? []
  const failures = state?.results.filter((result) => !result.ok) ?? []
  const originalSize = successes.reduce(
    (sum, result) => sum + result.file.size,
    0
  )
  const outputSize = successes.reduce(
    (sum, result) => sum + result.data.byteLength,
    0
  )
  const currentFile = state?.jobs[state.index]?.file
  const stages = count * 3 + 1
  const progress =
    state?.phase === "zipping"
      ? count * 3 + (state.zipProgress ?? 0)
      : state
        ? state.index * 3 +
          { decoding: 0, processing: 1, encoding: 2, done: 3 }[state.phase]
        : 0
  const [thumbnail, setThumbnail] = useState<string>()
  useEffect(() => {
    if (!currentFile) return
    const preview = URL.createObjectURL(currentFile)
    setThumbnail(preview)
    return () => URL.revokeObjectURL(preview)
  }, [currentFile])

  if (jobs.length < 2 && !state) return null
  return (
    <section
      aria-label="Batch export"
      className="flex max-h-[45svh] shrink-0 flex-col gap-3 overflow-y-auto rounded-md border border-border bg-card p-3 text-sm"
    >
      {!running && jobs.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="outline" onClick={run}>
            <FolderDown aria-hidden />
            Export all {jobs.length} as ZIP
          </Button>
          <span className="text-xs text-muted-foreground">
            {shared ? "Same settings for all" : "Each with its own settings"}
          </span>
        </div>
      )}
      {state && (
        <>
          <div className="flex items-center justify-between gap-2">
            <p role="status">
              {running
                ? `${phases[state.phase]} · ${Math.min(state.index + 1, count)} of ${count}`
                : state.status === "done"
                  ? `Export complete · ${successes.length} succeeded, ${failures.length} failed`
                  : state.status === "cancelled"
                    ? "Export cancelled"
                    : "Export failed"}
            </p>
            {running && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => abortRef.current?.abort()}
              >
                Cancel
              </Button>
            )}
          </div>
          {running && (
            <>
              <div className="flex min-w-0 items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {thumbnail && (
                  <img
                    src={thumbnail}
                    alt=""
                    className="size-9 rounded object-cover"
                  />
                )}
                <p className="min-w-0 break-all">
                  {state.phase === "zipping" ? ZIP_NAME : currentFile?.name}
                </p>
                <Loader2
                  className="size-4 shrink-0 motion-safe:animate-spin"
                  aria-hidden
                />
              </div>
              <div
                role="progressbar"
                aria-label="Batch export progress"
                aria-valuemin={0}
                aria-valuemax={stages}
                aria-valuenow={progress}
                aria-valuetext={`${completed} of ${count} files complete. ${phases[state.phase]}. ${duration(elapsed)} elapsed.`}
                className="relative h-2 overflow-hidden rounded-full bg-foreground/15"
              >
                <div
                  className="h-full bg-primary"
                  style={{
                    width: `${(progress / stages) * 100}%`,
                  }}
                />
                <div className="absolute inset-0 bg-primary/20 motion-safe:animate-pulse" />
              </div>
              <p
                className="font-mono text-xs text-muted-foreground"
                aria-live="off"
              >
                {duration(elapsed)} elapsed
                {estimate !== null
                  ? estimate >= 1000
                    ? ` · about ${duration(estimate)} remaining (estimate)`
                    : " · Longer than estimated"
                  : ""}{" "}
                · Processing on your device
              </p>
            </>
          )}
          {!running && (
            <p className="text-xs text-muted-foreground">
              {duration(elapsed)} elapsed · Snapshot of settings when export
              started
            </p>
          )}
          {state.status === "done" && successes.length > 0 && (
            <p>
              {formatBytes(originalSize)} → {formatBytes(outputSize)} (
              {formatSizeChange(originalSize, outputSize)})
            </p>
          )}
          {state.message && (
            <p role="alert" className="break-words text-destructive">
              {state.message}
            </p>
          )}
          {state.status === "done" &&
            successes.some((result) => result.adjusted) && (
              <p className="text-xs text-muted-foreground">
                {successes.filter((result) => result.adjusted).length} images
                were reduced to fit browser memory. Original files are kept.
              </p>
            )}
          {state.url && (
            <a
              href={state.url}
              download={ZIP_NAME}
              className={buttonVariants({ variant: "outline" })}
            >
              Download ZIP ({formatBytes(state.zipSize ?? 0)})
            </a>
          )}
          <details>
            <summary className="cursor-pointer text-xs">
              File status · {completed} of {count} finished
            </summary>
            <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-xs">
              {state.jobs.map((job, index) => {
                const result = state.results[index]
                return (
                  <li key={index} className="break-words">
                    {result
                      ? result.ok
                        ? "✓"
                        : "✕"
                      : running && state.index === index
                        ? "…"
                        : "·"}{" "}
                    {job.file.name} ·{" "}
                    {result
                      ? result.ok
                        ? result.adjusted
                          ? `Done · reduced to ${result.width} × ${result.height}`
                          : "Done"
                        : result.error
                      : state.status === "cancelled"
                        ? "Cancelled"
                        : running && state.index === index
                          ? phases[state.phase]
                          : state.status === "error"
                            ? "Not exported"
                            : "Queued"}
                  </li>
                )
              })}
            </ul>
          </details>
          {failures.length > 0 && (
            <ul
              aria-label="Failed exports"
              className="max-h-32 space-y-1 overflow-y-auto text-xs text-destructive"
            >
              {failures.map((result, index) => (
                <li key={index} className="break-words">
                  {result.file.name}: {result.error}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
