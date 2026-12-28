"use client"

import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

import { Button } from "@/components/ui/button"
import { useThemeToggle } from "@/components/theme-provider"
import { useMounted } from "@/hooks/use-mounted"

export function ThemeToggle({ className }: { className?: string }) {
  const mounted = useMounted()
  const { resolvedTheme } = useTheme()
  const toggleTheme = useThemeToggle()

  const isDark = mounted && resolvedTheme === "dark"

  return (
    <Button
      className={className}
      variant="ghost"
      size="icon-lg"
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={(event) => toggleTheme(event.currentTarget)}
      disabled={!mounted}
    >
      <span key={String(isDark)} className="relative size-4" aria-hidden="true">
        <Sun className={isDark ? "theme-icon-in" : "theme-icon-out"} />
        <Moon className={isDark ? "theme-icon-out" : "theme-icon-in"} />
      </span>
    </Button>
  )
}
