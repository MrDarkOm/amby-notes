import * as React from "react"

/**
 * Whether the round button of the phone's drawer has asked for the current section's controls, and
 * how to put them away. Outside the drawer it is always closed.
 */
export const SectionToolsContext = React.createContext<{ open: boolean; close: () => void }>({
  open: false,
  close: () => {},
})
