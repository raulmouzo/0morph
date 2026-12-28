import {
  RotateCcw,
  RotateCw,
  TrianglesCenterlineDashedHorizontal,
  TrianglesCenterlineDashedVertical,
  type LucideIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  flipGeometry,
  rotateGeometry,
  type Geometry,
  type GeometryTransform,
} from "@/lib/image/recipe"

function ToolButton({
  label,
  icon: Icon,
  pressed,
  onClick,
}: {
  label: string
  icon: LucideIcon
  pressed?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={pressed ? "secondary" : "outline"}
            size="icon-lg"
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
          />
        }
      >
        <Icon aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function TransformSettings({
  geometry,
  onTransform,
}: {
  geometry: Geometry
  onTransform: (transform: GeometryTransform) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <ToolButton
        label="Rotate left"
        icon={RotateCcw}
        onClick={() =>
          onTransform((current) => rotateGeometry(current, "counterclockwise"))
        }
      />
      <ToolButton
        label="Rotate right"
        icon={RotateCw}
        onClick={() =>
          onTransform((current) => rotateGeometry(current, "clockwise"))
        }
      />
      <ToolButton
        label="Flip horizontally"
        icon={TrianglesCenterlineDashedVertical}
        pressed={geometry.flipHorizontal}
        onClick={() =>
          onTransform((current) => flipGeometry(current, "horizontal"))
        }
      />
      <ToolButton
        label="Flip vertically"
        icon={TrianglesCenterlineDashedHorizontal}
        pressed={geometry.flipVertical}
        onClick={() =>
          onTransform((current) => flipGeometry(current, "vertical"))
        }
      />
    </div>
  )
}
