// Synthetic HTML with the markup Word for the web puts around a pasted picture.

/** A 1x1 PNG. */
export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmMIQAAAABJRU5ErkJggg=="

export const PNG_URL = `data:image/png;base64,${PNG_BASE64}`

export const wordParagraph = (inner: string) =>
  `<div class="OutlineElement Ltr"><p class="Paragraph">${inner}<span class="EOP"> </span></p></div>`

export const wordText = (text: string) =>
  wordParagraph(`<span class="TextRun"><span class="NormalTextRun">${text}</span></span>`)

export const wordPicture = (src: string) =>
  wordParagraph(
    `<span><span class="TextRun EmptyTextRun"></span>` +
      `<span class="WACImageContainer NoPadding BlobObject" role="presentation">` +
      `<img width="240" height="120" src="${src}" class="WACImage" unselectable="on"></span></span>`,
  )
