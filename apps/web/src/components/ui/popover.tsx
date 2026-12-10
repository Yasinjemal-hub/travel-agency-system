import * as React from "react"
import { cn } from "@/lib/utils"
import { Popover as PopoverPrimitive } from "radix-ui"

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

const PopoverTrigger = React.forwardRef<any, React.ComponentProps<typeof PopoverPrimitive.Trigger>>(function PopoverTrigger({
  ...props
}, ref) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} ref={ref} />
})

const PopoverContent = React.forwardRef<any, React.ComponentProps<typeof PopoverPrimitive.Content>>(function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}, ref) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className
        )}
        {...props} ref={ref}
      />
    </PopoverPrimitive.Portal>
  )
})

const PopoverAnchor = React.forwardRef<any, React.ComponentProps<typeof PopoverPrimitive.Anchor>>(function PopoverAnchor({
  ...props
}, ref) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} ref={ref} />
})

const PopoverHeader = React.forwardRef<any, React.ComponentProps<"div">>(function PopoverHeader({ className, ...props }, ref) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-1 text-sm", className)}
      {...props} ref={ref}
    />
  )
})

const PopoverTitle = React.forwardRef<any, React.ComponentProps<"h2">>(function PopoverTitle({ className, ...props }, ref) {
  return (
    <div
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props} ref={ref}
    />
  )
})

const PopoverDescription = React.forwardRef<any, React.ComponentProps<"p">>(function PopoverDescription({
  className,
  ...props
}, ref) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props} ref={ref}
    />
  )
})

export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
  PopoverHeader,
  PopoverTitle,
  PopoverDescription,
}
