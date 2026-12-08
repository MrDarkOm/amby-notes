export function auditTsx(
  source: string,
  path?: string,
): {
  paletteColors: number
  arbitraryColors: number
  inlineStyleColors: number
  arbitraryFontSizes: number
  arbitraryZIndices: number
  zIndexValues: string[]
  rawButtons: number
  sharedButtons: number
  menuRolesOutsideUi: number
}

export function auditCss(source: string): {
  customPropertyColors: number
  declarationColors: number
  boxShadows: number
}
