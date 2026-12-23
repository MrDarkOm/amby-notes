"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { motion } from "motion/react"

import { motionTransitions } from "@/lib/motion-config"
import { cn } from "@/lib/utils"

const MotionTabsTrigger = motion.create(TabsPrimitive.Trigger)

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        "bg-surface-sunken text-fg-muted inline-flex h-9 w-fit items-center justify-center rounded-lg p-[3px]",
        className,
      )}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <MotionTabsTrigger
      data-slot="tabs-trigger"
      className={cn(
        "data-[state=active]:bg-surface dark:data-[state=active]:text-fg [html[data-keyboard-nav=true]_&]:focus-visible:border-focus focus-visible:ring-focus/50 focus-visible:outline-focus dark:data-[state=active]:border-line-strong dark:data-[state=active]:bg-line-strong/30 text-fg dark:text-fg-muted inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap focus-visible:ring-1 focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:shadow-1 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      whileTap={{ scale: 0.98 }}
      transition={motionTransitions.fast}
      {...(props as React.ComponentProps<typeof MotionTabsTrigger>)}
    />
  )
}

const MotionTabsContent = motion.create(TabsPrimitive.Content)

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <MotionTabsContent
      data-slot="tabs-content"
      className={cn("flex-1 outline-hidden", className)}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      {...(props as React.ComponentProps<typeof MotionTabsContent>)}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
