import * as React from "react"
import { cn } from "@/lib/utils"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoreHorizontalIcon,
} from "lucide-react"

import { buttonVariants, type Button } from "@/components/ui/button"

const Pagination = React.forwardRef<any, React.ComponentProps<"nav">>(function Pagination({ className, ...props }, ref) {
  return (
    <nav
      role="navigation"
      aria-label="pagination"
      data-slot="pagination"
      className={cn("mx-auto flex w-full justify-center", className)}
      {...props} ref={ref}
    />
  )
})

const PaginationContent = React.forwardRef<any, React.ComponentProps<"ul">>(function PaginationContent({
  className,
  ...props
}, ref) {
  return (
    <ul
      data-slot="pagination-content"
      className={cn("flex flex-row items-center gap-1", className)}
      {...props} ref={ref}
    />
  )
})

const PaginationItem = React.forwardRef<any, React.ComponentProps<"li">>(function PaginationItem({ ...props }, ref) {
  return <li data-slot="pagination-item" {...props} ref={ref} />
})

type PaginationLinkProps = {
  isActive?: boolean
} & Pick<React.ComponentProps<typeof Button>, "size"> &
  React.ComponentProps<"a">

const PaginationLink = React.forwardRef<any, PaginationLinkProps>(function PaginationLink({
  className,
  isActive,
  size = "icon",
  ...props
}, ref) {
  return (
    <a
      aria-current={isActive ? "page" : undefined}
      data-slot="pagination-link"
      data-active={isActive}
      className={cn(
        buttonVariants({
          variant: isActive ? "outline" : "ghost",
          size,
        }),
        className
      )}
      {...props} ref={ref}
    />
  )
})

const PaginationPrevious = React.forwardRef<any, React.ComponentProps<typeof PaginationLink>>(function PaginationPrevious({
  className,
  ...props
}, ref) {
  return (
    <PaginationLink
      aria-label="Go to previous page"
      size="default"
      className={cn("gap-1 px-2.5 sm:pl-2.5", className)}
      {...props} ref={ref}
    >
      <ChevronLeftIcon />
      <span className="hidden sm:block">Previous</span>
    </PaginationLink>
  )
})

const PaginationNext = React.forwardRef<any, React.ComponentProps<typeof PaginationLink>>(function PaginationNext({
  className,
  ...props
}, ref) {
  return (
    <PaginationLink
      aria-label="Go to next page"
      size="default"
      className={cn("gap-1 px-2.5 sm:pr-2.5", className)}
      {...props} ref={ref}
    >
      <span className="hidden sm:block">Next</span>
      <ChevronRightIcon />
    </PaginationLink>
  )
})

const PaginationEllipsis = React.forwardRef<any, React.ComponentProps<"span">>(function PaginationEllipsis({
  className,
  ...props
}, ref) {
  return (
    <span
      aria-hidden
      data-slot="pagination-ellipsis"
      className={cn("flex size-9 items-center justify-center", className)}
      {...props} ref={ref}
    >
      <MoreHorizontalIcon className="size-4" />
      <span className="sr-only">More pages</span>
    </span>
  )
})

export {
  Pagination,
  PaginationContent,
  PaginationLink,
  PaginationItem,
  PaginationPrevious,
  PaginationNext,
  PaginationEllipsis,
}
