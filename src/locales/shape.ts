import type { ru } from "./ru"

type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other"
type PluralKey<Key, Keys> = Key extends `${infer Base}_${PluralCategory}`
  ? `${Base}_one` extends Keys
    ? Key
    : never
  : never

/**
 * Every language follows the Russian dictionary. The bare key can stand for "other".
 * The structure test checks which plural forms each language requires.
 */
type LocaleShape<T> = {
  [K in keyof T as K extends PluralKey<K, keyof T> ? never : K]: T[K] extends string
    ? string
    : LocaleShape<T[K]>
} & {
  [K in keyof T as PluralKey<K, keyof T>]?: string
}

export type LocaleDictionary = LocaleShape<typeof ru>
