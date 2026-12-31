/**
 * The key by which the names of properties are one name, as `name_key` in the Rust core has it: NFC and
 * the ASCII case only, so «Заказчик» and «заказчик» are two names. Not `toLowerCase()`.
 */
export function propertyNameKey(name: string): string {
  return name.normalize("NFC").replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}
