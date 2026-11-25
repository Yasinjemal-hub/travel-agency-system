import * as React from "react"
import { cn } from "@/lib/utils"

const Table = React.forwardRef<any, React.ComponentProps<"table">>(function Table({ className, ...props }, ref) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props} ref={ref}
      />
    </div>
  )
})

const TableHeader = React.forwardRef<any, React.ComponentProps<"thead">>(function TableHeader({ className, ...props }, ref) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props} ref={ref}
    />
  )
})

const TableBody = React.forwardRef<any, React.ComponentProps<"tbody">>(function TableBody({ className, ...props }, ref) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props} ref={ref}
    />
  )
})

const TableFooter = React.forwardRef<any, React.ComponentProps<"tfoot">>(function TableFooter({ className, ...props }, ref) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const TableRow = React.forwardRef<any, React.ComponentProps<"tr">>(function TableRow({ className, ...props }, ref) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const TableHead = React.forwardRef<any, React.ComponentProps<"th">>(function TableHead({ className, ...props }, ref) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const TableCell = React.forwardRef<any, React.ComponentProps<"td">>(function TableCell({ className, ...props }, ref) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props} ref={ref}
    />
  )
})

const TableCaption = React.forwardRef<any, React.ComponentProps<"caption">>(function TableCaption({
  className,
  ...props
}, ref) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props} ref={ref}
    />
  )
})

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
