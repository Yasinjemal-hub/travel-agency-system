import * as React from "react"
import { cn } from "@/lib/utils"

const Card = React.forwardRef<any, React.ComponentProps<"div">>(function Card({ className, ...props }, ref) {
  return (
    <div
      data-slot="card"
      className={cn(
        "flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const CardHeader = React.forwardRef<any, React.ComponentProps<"div">>(function CardHeader({ className, ...props }, ref) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-2 px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:pb-6",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const CardTitle = React.forwardRef<any, React.ComponentProps<"div">>(function CardTitle({ className, ...props }, ref) {
  return (
    <div
      data-slot="card-title"
      className={cn("leading-none font-semibold", className)}
      {...props} ref={ref}
    />
  )
})

const CardDescription = React.forwardRef<any, React.ComponentProps<"div">>(function CardDescription({ className, ...props }, ref) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props} ref={ref}
    />
  )
})

const CardAction = React.forwardRef<any, React.ComponentProps<"div">>(function CardAction({ className, ...props }, ref) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const CardContent = React.forwardRef<any, React.ComponentProps<"div">>(function CardContent({ className, ...props }, ref) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-6", className)}
      {...props} ref={ref}
    />
  )
})

const CardFooter = React.forwardRef<any, React.ComponentProps<"div">>(function CardFooter({ className, ...props }, ref) {
  return (
    <div
      data-slot="card-footer"
      className={cn("flex items-center px-6 [.border-t]:pt-6", className)}
      {...props} ref={ref}
    />
  )
})

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
