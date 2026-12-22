// Synthetic HTML with the markup Word for the web puts around headings and list items: a
// heading is a paragraph with a role, and every list item is a list of its own that says
// its level.

import { wordText } from "./word-pictures"

export const wordHeading = (level: number, text: string) =>
  `<div class="OutlineElement Ltr"><p class="Paragraph" role="heading" aria-level="${level}">` +
  `<span class="TextRun" style="font-size: 24pt; font-weight: bold;">` +
  `<span class="NormalTextRun" data-ccp-parastyle="heading ${level}">${text}</span></span>` +
  `<span class="EOP"> </span></p></div>`

export interface WordItem {
  text: string
  level?: number
  ordered?: boolean
  list?: number
  position?: number
}

export const wordItem = ({ text, level = 1, ordered, list, position = 1 }: WordItem) => {
  const tag = ordered ? "ol" : "ul"
  const start = ordered ? ` start="${position}"` : ""
  return (
    `<div class="ListContainerWrapper"><${tag} class="ListStyle" role="list"${start}>` +
    `<li data-listid="${list ?? (ordered ? 2 : 1)}" data-aria-posinset="${position}" ` +
    `data-aria-level="${level}" role="listitem" class="OutlineElement Ltr">` +
    `<p class="Paragraph"><span class="TextRun"><span class="NormalTextRun">${text}</span></span>` +
    `<span class="EOP"> </span></p></li></${tag}></div>`
  )
}

export const WORD_STRUCTURE =
  wordHeading(1, "Title") +
  wordText("Intro") +
  wordHeading(2, "Part") +
  wordItem({ text: "one" }) +
  wordItem({ text: "two", position: 2 }) +
  wordItem({ text: "inner", level: 2 }) +
  wordItem({ text: "three", position: 3 }) +
  wordItem({ text: "first", ordered: true }) +
  wordItem({ text: "second", ordered: true, position: 2 }) +
  wordText("Outro")
