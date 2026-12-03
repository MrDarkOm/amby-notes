const NAME_COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" })

/**
 * Compares display names in OS/Explorer order: natural numbers first, then
 * Latin (English A–Z), then Cyrillic (Russian А–Я), case-insensitively.
 */
export function compareNames(left: string, right: string): number {
  return NAME_COLLATOR.compare(left, right)
}
