let cachedConvert: ((p: string) => string) | null = null

export function convertAssetPath(abs: string): string {
  if (cachedConvert) return cachedConvert(abs)
  // The API's converter is synchronous, but the module is loaded lazily. Use
  // the already exposed Tauri bridge for the first render when available so we
  // never briefly point an image at a guessed URL.
  const internals =
    typeof window === "undefined"
      ? undefined
      : (
          window as Window & {
            __TAURI_INTERNALS__?: {
              convertFileSrc?: (filePath: string, protocol?: string) => string
            }
          }
        ).__TAURI_INTERNALS__
  if (typeof internals?.convertFileSrc === "function") {
    return internals.convertFileSrc(abs, "asset")
  }
  // Last-resort fallback for a bridge that is still being initialised. This is
  // the URL shape used by Tauri on Unix; the converter-ready notification
  // below replaces it as soon as the bridge can provide the platform URL.
  const enc = encodeURIComponent(abs)
  return `asset://localhost/${enc}`
}

export async function loadAssetConverter() {
  const { convertFileSrc } = await import("@tauri-apps/api/core")
  cachedConvert = convertFileSrc
}
