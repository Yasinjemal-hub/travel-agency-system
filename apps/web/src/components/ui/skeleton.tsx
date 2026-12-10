import * as React from "react"
import { cn } from "@/lib/utils"

const Skeleton = React.forwardRef<any, React.ComponentProps<"div">>(function Skeleton({ className, ...props }, ref) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-accent", className)}
      {...props} ref={ref}
    />
  )
})

export { Skeleton }
