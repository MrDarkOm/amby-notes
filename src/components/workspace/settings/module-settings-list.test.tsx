// @vitest-environment happy-dom
// The list is narrow: a badge beside a plugin name must not squeeze it into pieces of words.
import { cleanup, render, screen } from "@testing-library/react"
import { Puzzle } from "lucide-react"
import { afterEach, expect, it } from "vitest"
import "@/lib/i18n"
import type { ModuleDef } from "../modules"
import { ModuleSettingsList } from "./module-settings-layout"

afterEach(cleanup)

it("moves the badge under a name it has no room beside, instead of breaking its words", () => {
  const entry = { id: "review-marker", icon: Puzzle, labelKey: "x" } as unknown as ModuleDef
  render(
    <ModuleSettingsList
      entries={[entry]}
      activeModules={[]}
      selectedId={undefined}
      onSelectedChange={() => {}}
      onToggle={() => {}}
      itemLabel={() => "Review Marker"}
      itemBadge={() => "Third-party"}
      itemToggleHidden={() => true}
    />,
  )
  const name = screen.getByText("Review Marker")
  const badge = screen.getByText("Third-party")
  expect(badge.parentElement).toBe(name.parentElement)
  expect(name.parentElement?.className).toContain("flex-wrap")
  // A name keeps its own width before it wraps: it does not shrink to what the badge leaves.
  expect(name.className).not.toContain("flex-1")
})
