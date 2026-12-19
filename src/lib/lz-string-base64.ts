// Pure-TypeScript implementation of Pieroxy's LZ-String Base64 codec
// (`compressToBase64` / `decompressFromBase64`), used by Obsidian's Excalidraw plugin
// for ```compressed-json blocks in `.excalidraw.md` files.

const KEY_STR_BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/="

const BASE64_REVERSE = new Map<string, number>()
for (let i = 0; i < KEY_STR_BASE64.length; i++) {
  BASE64_REVERSE.set(KEY_STR_BASE64.charAt(i), i)
}

function compress(
  uncompressed: string,
  bitsPerChar: number,
  getCharFromInt: (a: number) => string,
): string {
  if (uncompressed == null) return ""
  const dictionary = new Map<string, number>()
  const dictionaryToCreate = new Set<string>()
  let w = ""
  let enlargeIn = 2
  let dictSize = 3
  let numBits = 2
  const data: string[] = []
  let dataVal = 0
  let dataPosition = 0

  const writeBits = (value: number, bits: number) => {
    let v = value
    for (let i = 0; i < bits; i++) {
      dataVal = (dataVal << 1) | (v & 1)
      if (dataPosition === bitsPerChar - 1) {
        dataPosition = 0
        data.push(getCharFromInt(dataVal))
        dataVal = 0
      } else {
        dataPosition++
      }
      v >>= 1
    }
  }

  const writeZeroBits = (bits: number) => {
    for (let i = 0; i < bits; i++) {
      dataVal = dataVal << 1
      if (dataPosition === bitsPerChar - 1) {
        dataPosition = 0
        data.push(getCharFromInt(dataVal))
        dataVal = 0
      } else {
        dataPosition++
      }
    }
  }

  const flushEntry = (entry: string) => {
    if (dictionaryToCreate.has(entry)) {
      const code = entry.charCodeAt(0)
      if (code < 256) {
        writeZeroBits(numBits)
        writeBits(code, 8)
      } else {
        let value = 1
        for (let i = 0; i < numBits; i++) {
          dataVal = (dataVal << 1) | value
          if (dataPosition === bitsPerChar - 1) {
            dataPosition = 0
            data.push(getCharFromInt(dataVal))
            dataVal = 0
          } else {
            dataPosition++
          }
          value = 0
        }
        writeBits(code, 16)
      }
      enlargeIn--
      if (enlargeIn === 0) {
        enlargeIn = 1 << numBits
        numBits++
      }
      dictionaryToCreate.delete(entry)
    } else {
      writeBits(dictionary.get(entry)!, numBits)
    }
    enlargeIn--
    if (enlargeIn === 0) {
      enlargeIn = 1 << numBits
      numBits++
    }
  }

  for (let ii = 0; ii < uncompressed.length; ii++) {
    const c = uncompressed.charAt(ii)
    if (!dictionary.has(c)) {
      dictionary.set(c, dictSize++)
      dictionaryToCreate.add(c)
    }
    const wc = w + c
    if (dictionary.has(wc)) {
      w = wc
    } else {
      flushEntry(w)
      dictionary.set(wc, dictSize++)
      w = c
    }
  }

  if (w !== "") {
    flushEntry(w)
  }

  // Mark end of stream (code 2)
  writeBits(2, numBits)

  // Flush the last char
  while (true) {
    dataVal = dataVal << 1
    if (dataPosition === bitsPerChar - 1) {
      data.push(getCharFromInt(dataVal))
      break
    } else {
      dataPosition++
    }
  }

  return data.join("")
}

function decompress(
  length: number,
  resetValue: number,
  getNextValue: (index: number) => number,
): string | null {
  const dictionary: string[] = ["0", "1", "2"]
  let enlargeIn = 4
  let dictSize = 4
  let numBits = 3
  const result: string[] = []

  const data = {
    val: getNextValue(0),
    position: resetValue,
    index: 1,
  }

  const readBits = (maxPower: number): number => {
    let bits = 0
    let power = 1
    while (power !== maxPower) {
      const resb = data.val & data.position
      data.position >>= 1
      if (data.position === 0) {
        data.position = resetValue
        data.val = getNextValue(data.index++)
      }
      bits |= (resb > 0 ? 1 : 0) * power
      power <<= 1
    }
    return bits
  }

  const next = readBits(4)
  let c: string
  if (next === 0) {
    c = String.fromCharCode(readBits(256))
  } else if (next === 1) {
    c = String.fromCharCode(readBits(65536))
  } else if (next === 2) {
    return ""
  } else {
    return null
  }

  dictionary[3] = c
  let w = c
  result.push(c)

  while (true) {
    if (data.index > length) {
      return ""
    }

    let cc = readBits(1 << numBits)
    if (cc === 0) {
      dictionary[dictSize++] = String.fromCharCode(readBits(256))
      cc = dictSize - 1
      enlargeIn--
    } else if (cc === 1) {
      dictionary[dictSize++] = String.fromCharCode(readBits(65536))
      cc = dictSize - 1
      enlargeIn--
    } else if (cc === 2) {
      return result.join("")
    }

    if (enlargeIn === 0) {
      enlargeIn = 1 << numBits
      numBits++
    }

    let entry: string
    if (dictionary[cc] !== undefined) {
      entry = dictionary[cc]
    } else if (cc === dictSize) {
      entry = w + w.charAt(0)
    } else {
      return null
    }

    result.push(entry)
    dictionary[dictSize++] = w + entry.charAt(0)
    enlargeIn--
    w = entry

    if (enlargeIn === 0) {
      enlargeIn = 1 << numBits
      numBits++
    }
  }
}

export function compressToBase64(input: string): string {
  if (input == null) return ""
  const res = compress(input, 6, (a) => KEY_STR_BASE64.charAt(a))
  switch (res.length % 4) {
    case 0:
      return res
    case 1:
      return res + "==="
    case 2:
      return res + "=="
    case 3:
      return res + "="
    default:
      return res
  }
}

export function decompressFromBase64(input: string): string | null {
  if (input == null) return ""
  if (input === "") return null
  return decompress(input.length, 32, (index) => BASE64_REVERSE.get(input.charAt(index)) ?? 0)
}
