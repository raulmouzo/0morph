"use client"

import * as React from "react"
import { flushSync } from "react-dom"
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes"

const ThemeToggleContext = React.createContext<(origin?: HTMLElement) => void>(
  () => {}
)

function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={true}
      disableTransitionOnChange
      {...props}
    >
      <ThemeTransition>{children}</ThemeTransition>
    </NextThemesProvider>
  )
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  )
}

function ThemeTransition({ children }: { children: React.ReactNode }) {
  const { resolvedTheme, setTheme } = useTheme()
  const transitioning = React.useRef(false)

  const toggleTheme = React.useCallback(
    (origin?: HTMLElement) => {
      if (transitioning.current) return

      const update = () => setTheme(resolvedTheme === "dark" ? "light" : "dark")
      if (
        !document.startViewTransition ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        update()
        return
      }

      const rect = origin?.getBoundingClientRect()
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
      const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      )
      const root = document.documentElement
      root.style.setProperty("--theme-reveal-x", `${x}px`)
      root.style.setProperty("--theme-reveal-y", `${y}px`)
      root.style.setProperty("--theme-reveal-radius", `${radius}px`)
      root.dataset.themeTransition = ""
      transitioning.current = true

      const transition = document.startViewTransition(() => {
        // The snapshot must include next-themes' effect that applies the class.
        flushSync(update)
      })
      void transition.ready.catch(() => {})
      void transition.finished
        .finally(() => {
          delete root.dataset.themeTransition
          root.style.removeProperty("--theme-reveal-x")
          root.style.removeProperty("--theme-reveal-y")
          root.style.removeProperty("--theme-reveal-radius")
          transitioning.current = false
        })
        .catch(() => {})
    },
    [resolvedTheme, setTheme]
  )

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) {
        return
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return
      }

      if (event.key.toLowerCase() !== "d") {
        return
      }

      if (isTypingTarget(event.target)) {
        return
      }

      toggleTheme()
    }

    window.addEventListener("keydown", onKeyDown)

    return () => {
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [toggleTheme])

  return (
    <ThemeToggleContext.Provider value={toggleTheme}>
      {children}
    </ThemeToggleContext.Provider>
  )
}

function useThemeToggle() {
  return React.useContext(ThemeToggleContext)
}

export { ThemeProvider, useThemeToggle }
