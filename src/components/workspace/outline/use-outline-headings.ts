import * as React from "react"

import { subscribeOutline, type OutlineHeading, type OutlineSource } from "./outline-registry"

/** Typing is not read letter by letter. */
const REFRESH_MS = 200

function sameHeadings(a: OutlineHeading[], b: OutlineHeading[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, index) => item.level === b[index]!.level && item.text === b[index]!.text)
  )
}

/** The headings of the note `find` answers for, read again a moment after they change. */
export function useOutlineHeadings(find: () => OutlineSource | null): OutlineHeading[] {
  const [headings, setHeadings] = React.useState<OutlineHeading[]>([])
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = () => {
      timer = null
      const next = find()?.headings() ?? []
      setHeadings((previous) => (sameHeadings(previous, next) ? previous : next))
    }
    const schedule = () => {
      timer ??= setTimeout(read, REFRESH_MS)
    }
    setHeadings([])
    schedule()
    const unsubscribe = subscribeOutline(schedule)
    return () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [find])
  return headings
}
