/** Preserve Windows verbatim paths: Win32 does not accept '/' after '\\?\'. */
export function joinStoragePath(parent: string, child: string): string {
  const separator = parent.includes("\\") ? "\\" : "/"
  return `${parent.replace(/[\\/]$/u, "")}${separator}${child.replace(/[\\/]/g, separator)}`
}

/** The last part of a path, in one Unicode form so that names compare. */
export function fileNameOf(path: string): string {
  return (path.split(/[\\/]/u).pop() ?? path).normalize("NFC")
}
