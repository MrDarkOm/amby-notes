// Pictures that pasted HTML holds itself. Word for the web puts a picture into the copied
// text as a `data:` address, which the image schema does not take, and Word for the desktop
// names a `file:` in its own temporary folder. A `data:` picture is stored like a pasted
// image file; whatever cannot be stored is taken out of the paste and said.

/** The limit of `import_asset_bytes` (`MAX_PASTED_BYTES` in amby-core). */
const MAX_PICTURE_BYTES = 25 * 1024 * 1024

/** Addresses that mean nothing once the clipboard is gone. */
const OWN_ADDRESS = /^\s*(?:data|file|blob):/iu

export interface PastedPictures {
  body: HTMLElement
  images: HTMLImageElement[]
}

/** The pasted HTML and its pictures that are not addresses of their own, or null. */
export function readPastedPictures(html: string): PastedPictures | null {
  if (!/(?:data|file|blob):/iu.test(html)) return null
  // A parsed document runs nothing and loads nothing.
  const { body } = new DOMParser().parseFromString(html, "text/html")
  const images = Array.from(body.querySelectorAll("img")).filter((image) =>
    OWN_ADDRESS.test(image.getAttribute("src") ?? ""),
  )
  return images.length ? { body, images } : null
}

/** The extension the bytes themselves ask for; the declared type is not trusted. */
function pictureExtension(bytes: Uint8Array): string | null {
  const at = (offset: number, text: string) =>
    [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0))
  if (at(0, "\x89PNG\r\n\x1a\n")) return "png"
  if (at(0, "\xff\xd8\xff")) return "jpg"
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "gif"
  if (at(0, "RIFF") && at(8, "WEBP")) return "webp"
  if (at(0, "BM")) return "bmp"
  if (at(4, "ftypavif") || at(4, "ftypavis")) return "avif"
  return null
}

/** The bytes of a base64 `data:` picture; null when it is damaged, too large or no picture. */
export function decodeDataPicture(address: string): { bytes: Uint8Array; ext: string } | null {
  const comma = address.indexOf(",")
  if (comma < 0 || !/^\s*data:image\/[^,]*;base64\s*$/iu.test(address.slice(0, comma))) return null
  const payload = address.slice(comma + 1).replace(/\s+/gu, "")
  if ((payload.length / 4) * 3 > MAX_PICTURE_BYTES + 2) return null
  let binary: string
  try {
    binary = atob(payload)
  } catch {
    return null
  }
  if (binary.length > MAX_PICTURE_BYTES) return null
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  const ext = pictureExtension(bytes)
  return ext ? { bytes, ext } : null
}

/** Whether anything is left to paste once the unstored pictures are taken out. */
export function hasPasteContent(body: HTMLElement): boolean {
  return Boolean(body.textContent?.trim() || body.querySelector("img, table, hr"))
}
