export function auditTsx(
  source: string,
  path?: string,
): {
  paletteColors: number
  arbitraryColors: number
  inlineStyleColors: number
  arbitraryFontSizes: number
  arbitraryZIndices: number
  rawShadows: number
  rawZIndices: number
  zIndexValues: string[]
  rawButtons: number
  styledRawButtonsOutsideUi: number
  sharedButtons: number
  menuRolesOutsideUi: number
}

export function auditCss(
  source: string,
  path?: string,
): {
  customPropertyColors: number
  declarationColors: number
  selectorColors: number
  literalDurations: number
  boxShadows: number
}

type FileCounts = Record<string, Partial<ReturnType<typeof auditTsx> & ReturnType<typeof auditCss>>>

export function runAudit(): { files: FileCounts }

export function designRegressions(files: FileCounts, baseline: FileCounts): string[]
