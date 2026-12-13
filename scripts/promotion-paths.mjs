export const PROMOTION_PATHS_FILE = "scripts/dev-only-paths.txt"

export function parsePromotionPaths(contents) {
  const groups = new Map([
    ["[dev-only]", []],
    ["[dev-and-beta]", []],
  ])
  let entries
  for (const raw of contents.split("\n")) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    if (groups.has(line)) {
      entries = groups.get(line)
    } else {
      if (!entries) throw new Error(`Missing promotion path section in ${PROMOTION_PATHS_FILE}`)
      entries.push(line)
    }
  }
  const [devOnly, devAndBeta] = groups.values()
  if (!devOnly.length || !devAndBeta.length) {
    throw new Error(`Both promotion path groups must be listed in ${PROMOTION_PATHS_FILE}`)
  }
  return { devOnly, devAndBeta }
}
