"use client"

import { useScopedPortalTarget } from "@/lib/modules/host/plugin-portals"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"
import { motion } from "motion/react"

import { dialogOverlayClassName } from "./dialog-styles"
import { cn } from "@/lib/utils"
import { currentFocusTarget } from "@/lib/focus-successor"
import i18n from "@/lib/i18n"
import { motionTransitions } from "@/lib/motion-config"

const MotionDialogOverlay = motion.create(DialogPrimitive.Overlay)
const MotionDialogContent = motion.create(DialogPrimitive.Content)
const MotionDialogClose = motion.create(DialogPrimitive.Close)

/**
 * Where focus goes when a dialog closes. Radix returns it only to a `DialogTrigger`, and most of
 * Amby's dialogs are controlled and opened from a button, a menu item or a lane's "+", so focus
 * used to fall to the page body and the next Tab started from the tab bar. The last element that had
 * focus outside any dialog is remembered; an item of a menu stands for the menu's trigger (the item
 * is gone by the time the dialog closes), and the element's parent is kept as a fallback for an opener
 * that has been removed meanwhile.
 */
interface FocusReturn {
  opener: HTMLElement | null
  neighbour: HTMLElement | null
  /**
   * The dialog was dismissed (Escape, the X, a click outside, a close button): Radix asked the owner
   * to close it. A dialog that the owner closes on its own (its action succeeded) is not dismissed,
   * and the focus is not sent back: the opener may be a tree row whose keys act on another item.
   */
  dismissed: boolean
}

let lastOutside: FocusReturn = { opener: null, neighbour: null, dismissed: false }
let trackerInstalled = false

function returnTargetFor(element: HTMLElement): FocusReturn {
  const menu = element.closest<HTMLElement>('[role="menu"], [role="listbox"]')
  if (menu) {
    const triggerId = menu.getAttribute("aria-labelledby")
    const trigger = triggerId ? document.getElementById(triggerId) : null
    if (trigger) {
      return { opener: trigger, neighbour: trigger.parentElement, dismissed: false }
    }
  }
  return { opener: element, neighbour: element.parentElement, dismissed: false }
}

function installFocusTracker() {
  if (trackerInstalled || typeof document === "undefined") return
  trackerInstalled = true
  document.addEventListener(
    "focusin",
    (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || target === document.body) return
      if (target.closest('[role="dialog"], [role="alertdialog"]')) return
      lastOutside = returnTargetFor(target)
    },
    true,
  )
}

/** Can this element take the focus now: attached, enabled, visible and not inert? */
function canTakeFocus(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected) return false
  if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") {
    return false
  }
  if (element.closest("[hidden], [inert]")) return false
  const style = window.getComputedStyle(element)
  return style.display !== "none" && style.visibility !== "hidden"
}

/**
 * Gives the focus back without scrolling: nothing behind a dialog scrolls while it is open. A rich
 * editor focuses itself: after a bare `focus()` the caret is at the start of its text, and
 * ProseMirror then restores its own caret and scrolls a note that was scrolled away from it.
 */
function giveFocusBack(opener: HTMLElement) {
  // Tiptap leaves its editor on the element.
  const view = (opener as { editor?: { view?: { editable: boolean; focus: () => void } } }).editor
    ?.view
  if (view?.editable) view.focus()
  else opener.focus({ preventScroll: true })
}

function focusFirstIn(container: HTMLElement | null): boolean {
  if (!container?.isConnected) return false
  const candidates = container.querySelectorAll<HTMLElement>(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  )
  const candidate = Array.from(candidates).find(canTakeFocus)
  candidate?.focus()
  return Boolean(candidate)
}

/**
 * Is the focus free to be sent back? Only when nothing else took it (it is nowhere, on the body, or
 * still in the closing dialog) and no other dialog or menu is open: an action that moved the focus on
 * (a new note into the editor, a second dialog, a rename in place) keeps what it did.
 */
function focusIsFree(closing: EventTarget | null): boolean {
  const content = closing instanceof Element ? closing : null
  const active = document.activeElement
  if (active && active !== document.body && !content?.contains(active)) return false
  const others = document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], [role="menu"]:not([data-state="closed"])',
  )
  return !Array.from(others).some(
    (other) =>
      other !== content && !content?.contains(other) && !other.closest('[data-state="closed"]'),
  )
}

const FocusReturnContext = React.createContext<React.MutableRefObject<FocusReturn> | null>(null)

function Dialog({
  open,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const returnRef = React.useRef<FocusReturn>({ opener: null, neighbour: null, dismissed: false })
  const wasOpen = React.useRef(false)
  const alive = React.useRef(true)
  const openNow = React.useRef(open)
  openNow.current = open
  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  React.useState(installFocusTracker)
  // Layout effects of this component run before the dialog content mounts and takes the focus.
  React.useLayoutEffect(() => {
    if (open && !wasOpen.current) returnRef.current = { ...lastOutside, dismissed: false }
    wasOpen.current = Boolean(open)
  }, [open])
  return (
    <FocusReturnContext.Provider value={returnRef}>
      <DialogPrimitive.Root
        data-slot="dialog"
        open={open}
        onOpenChange={(next) => {
          // Radix asks to close only for a dismissal; the owner's own closing never comes through here.
          const state = returnRef.current
          if (!next) {
            state.dismissed = true
            // An owner may refuse to close (it is busy): the dialog stays, and a later close by its
            // own action is a completion, not a dismissal.
            setTimeout(() => {
              if (alive.current && openNow.current) state.dismissed = false
            }, 0)
          }
          onOpenChange?.(next)
        }}
        {...props}
      />
    </FocusReturnContext.Provider>
  )
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  container,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  const target = useScopedPortalTarget(container)
  if (target === null) return null
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={target} {...props} />
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <MotionDialogOverlay
      data-slot="dialog-overlay"
      className={cn(dialogOverlayClassName, className)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={motionTransitions.enter}
      {...(props as React.ComponentProps<typeof MotionDialogOverlay>)}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  positioned = false,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> &
  Pick<React.ComponentProps<typeof MotionDialogContent>, "initial" | "transition"> & {
    showCloseButton?: boolean
    positioned?: boolean
  }) {
  const focusReturn = React.useContext(FocusReturnContext)
  const verticalOffset =
    typeof className === "string" && className.includes("translate-y-0") ? 0 : "-50%"

  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <MotionDialogContent
        data-slot="dialog-content"
        className={cn(
          "fixed z-dialog grid w-full max-w-[calc(100%-2rem)] gap-4 rounded-lg border bg-surface-overlay p-6 shadow-3 sm:max-w-lg",
          !positioned && "top-[50%] left-[50%]",
          className,
        )}
        initial={
          positioned ? { opacity: 0 } : { opacity: 0, scale: 0.95, x: "-50%", y: verticalOffset }
        }
        animate={
          positioned ? { opacity: 1 } : { opacity: 1, scale: 1, x: "-50%", y: verticalOffset }
        }
        transition={motionTransitions.enter}
        {...(props as React.ComponentProps<typeof MotionDialogContent>)}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (event.defaultPrevented) return
          const target = focusReturn?.current
          // Only a dismissed dialog gives the focus back. After a success it stays wherever the action
          // put it (Radix's own default), never on the opener, whose keys may act on another item.
          if (!target?.dismissed || !(target.opener || target.neighbour)) return
          // Radix would send the focus to a DialogTrigger only; here it goes to the opener, else
          // to the first control next to where the opener was, and only if nobody else took it.
          event.preventDefault()
          if (!focusIsFree(event.target)) return
          const opener = currentFocusTarget(target.opener)
          if (canTakeFocus(opener)) giveFocusBack(opener)
          else focusFirstIn(target.neighbour)
        }}
      >
        {children}
        {showCloseButton && (
          <MotionDialogClose
            data-slot="dialog-close"
            className="text-fg-muted hover:bg-surface-hover hover:text-fg focus-visible:ring-focus absolute top-[19px] right-3.5 flex size-7 items-center justify-center rounded-md outline-hidden focus-visible:ring-1 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
            whileTap={{ scale: 0.92 }}
            transition={motionTransitions.fast}
          >
            <XIcon strokeWidth={1.75} />
            <span className="sr-only">{i18n.t("common.close")}</span>
          </MotionDialogClose>
        )}
      </MotionDialogContent>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        // Clears the absolutely placed close button: no title under it, content starts below it.
        "flex min-h-8 flex-col justify-center gap-2 pr-8 text-center sm:text-left",
        className,
      )}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-fg-muted text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
