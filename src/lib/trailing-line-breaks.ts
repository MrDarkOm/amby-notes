/** The text a person leaves in a multi-line field: a line break at its end is an Enter that was
 *  pressed to confirm. A value that was not edited stays as it is. */
export function withoutTrailingLineBreaks(value: string, initial: string): string {
  return value === initial ? value : value.replace(/[\r\n]+$/u, "")
}
