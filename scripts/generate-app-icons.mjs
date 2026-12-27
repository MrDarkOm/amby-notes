// Renders every raster of the main Amby icon from the vector sources in
// `src-tauri/icons/source`. The `writer` and `legacy` styles are finished rasters and
// are not touched here. Run: `node scripts/generate-app-icons.mjs`.
import { Buffer } from "node:buffer"
import { spawnSync } from "node:child_process"
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { execPath } from "node:process"
import { fileURLToPath } from "node:url"

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const iconsDir = join(repoRoot, "src-tauri", "icons")
const sourceDir = join(iconsDir, "source")
const variantsDir = join(iconsDir, "variants")
const publicDir = join(repoRoot, "public", "app-icons")
const siteDir = join(repoRoot, "site", "assets")
const prototypeDir = join(repoRoot, "design", "mobile-prototype-phone", "app-icons")
const androidResDirs = [
  join(iconsDir, "android"),
  join(variantsDir, "android"),
  join(repoRoot, "src-tauri", "gen", "android", "app", "src", "main", "res"),
]

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
// The first layer is the one the Tauri dev window uses.
const ICO_SIZES = [32, 16, 24, 48, 64, 128, 256]

const temp = await mkdtemp(join(tmpdir(), "amby-app-icons-"))
let runs = 0

function tauriIcon(args) {
  const cli = join(repoRoot, "node_modules", "@tauri-apps", "cli", "tauri.js")
  const result = spawnSync(execPath, [cli, "icon", ...args], { cwd: repoRoot, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Tauri icon generation failed: ${result.stderr}`)
}

/** Renders one vector source at each size and returns the PNG files by size. */
async function render(source, sizes) {
  const output = join(temp, `run-${(runs += 1)}`)
  await mkdir(output)
  const unique = [...new Set(sizes)]
  tauriIcon([
    join(sourceDir, `${source}.svg`),
    "--output",
    output,
    ...unique.flatMap((size) => ["--png", String(size)]),
  ])
  const files = new Map()
  for (const size of unique) files.set(size, await readFile(join(output, `${size}x${size}.png`)))
  return files
}

/** Small sizes use their own drawings: a pixel grid at 16, heavier details up to 64. */
function sourceForSize(platform, tone, size) {
  if (size <= 16) return `tile-${tone}-16`
  if (size <= 44) return `${platform}-${tone}-32`
  if (size <= 71) return `${platform}-${tone}-64`
  return `${platform}-${tone}`
}

async function renderTiles(platform, tone, sizes) {
  const bySource = new Map()
  for (const size of sizes) {
    const source = sourceForSize(platform, tone, size)
    bySource.set(source, [...(bySource.get(source) ?? []), size])
  }
  const files = new Map()
  for (const [source, group] of bySource) {
    for (const [size, png] of await render(source, group)) files.set(size, png)
  }
  return files
}

function buildIco(tiles) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(ICO_SIZES.length, 4)
  const directory = Buffer.alloc(ICO_SIZES.length * 16)
  let offset = header.length + directory.length
  const images = ICO_SIZES.map((size, index) => {
    const image = tiles.get(size)
    const at = index * 16
    directory.writeUInt8(size === 256 ? 0 : size, at)
    directory.writeUInt8(size === 256 ? 0 : size, at + 1)
    directory.writeUInt16LE(1, at + 4)
    directory.writeUInt16LE(32, at + 6)
    directory.writeUInt32LE(image.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += image.length
    return image
  })
  return Buffer.concat([header, directory, ...images])
}

function icnsChunks(data) {
  if (data.toString("ascii", 0, 4) !== "icns" || data.readUInt32BE(4) !== data.length) {
    throw new Error("Invalid ICNS header")
  }
  const chunks = new Map()
  for (let offset = 8; offset < data.length;) {
    const type = data.toString("ascii", offset, offset + 4)
    const size = data.readUInt32BE(offset + 4)
    if (size < 8 || offset + size > data.length || chunks.has(type)) {
      throw new Error(`Invalid ICNS chunk: ${type}`)
    }
    chunks.set(type, data.subarray(offset, offset + size))
    offset += size
  }
  return chunks
}

/** Takes each ICNS layer from the drawing made for its size. */
async function buildIcns(tone) {
  const layers = {
    [`macos-${tone}`]: ["ic07", "ic08", "ic09", "ic10", "ic13", "ic14"],
    [`macos-${tone}-32`]: ["ic11", "il32", "l8mk"],
    [`macos-${tone}-64`]: ["ic12"],
    [`tile-${tone}-16`]: ["is32", "s8mk"],
  }
  const picked = []
  for (const [source, types] of Object.entries(layers)) {
    const output = join(temp, `icns-${source}`)
    tauriIcon([join(sourceDir, `${source}.svg`), "--output", output])
    const chunks = icnsChunks(await readFile(join(output, "icon.icns")))
    for (const type of types) {
      if (!chunks.has(type)) throw new Error(`Missing ICNS layer ${type} in ${source}`)
      picked.push(chunks.get(type))
    }
  }
  const body = Buffer.concat(picked)
  const header = Buffer.alloc(8)
  header.write("icns", 0, "ascii")
  header.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([header, body])
}

const WINDOWS_TILES = {
  30: "Square30x30Logo.png",
  44: "Square44x44Logo.png",
  50: "StoreLogo.png",
  71: "Square71x71Logo.png",
  89: "Square89x89Logo.png",
  107: "Square107x107Logo.png",
  142: "Square142x142Logo.png",
  150: "Square150x150Logo.png",
  284: "Square284x284Logo.png",
  310: "Square310x310Logo.png",
}
const BUNDLE_TILES = {
  32: "32x32.png",
  64: "64x64.png",
  128: "128x128.png",
  256: "128x128@2x.png",
  512: "icon.png",
}
const IOS_ICONS = [
  [20, ["1x", "2x", "2x-1", "3x"]],
  [29, ["1x", "2x", "2x-1", "3x"]],
  [40, ["1x", "2x", "2x-1", "3x"]],
  [60, ["2x", "3x"]],
  [76, ["1x", "2x"]],
  [83.5, ["2x"]],
  [512, ["2x"]],
]

async function generateDesktop() {
  const styles = [
    { tone: "dark", name: "default" },
    { tone: "light", name: "default-light" },
  ]
  for (const { tone, name } of styles) {
    const tiles = await renderTiles("desktop", tone, [
      ...ICO_SIZES,
      512,
      ...(tone === "dark" ? Object.keys(WINDOWS_TILES).map(Number) : []),
    ])
    const ico = buildIco(tiles)
    const icns = await buildIcns(tone)
    const macosPng = (await render(`macos-${tone}`, [512])).get(512)
    await writeFile(join(variantsDir, "desktop", `${name}.png`), tiles.get(512))
    await writeFile(join(variantsDir, "desktop", `${name}.ico`), ico)
    await writeFile(join(variantsDir, "macos", `${name}.png`), macosPng)
    await writeFile(join(variantsDir, "macos", `${name}.icns`), icns)
    await writeFile(join(publicDir, `${name}.png`), tiles.get(256))
    if (tone !== "dark") continue
    for (const [size, file] of Object.entries({ ...WINDOWS_TILES, ...BUNDLE_TILES })) {
      await writeFile(join(iconsDir, file), tiles.get(Number(size)))
    }
    await writeFile(join(iconsDir, "icon.ico"), ico)
    await writeFile(join(iconsDir, "icon.icns"), icns)
    await writeFile(join(iconsDir, "icon-macos.png"), macosPng)
    await writeFile(join(siteDir, "icon.png"), tiles.get(512))
    await writeFile(join(siteDir, "favicon.png"), tiles.get(32))
    await writeFile(join(prototypeDir, "default.png"), tiles.get(256))
  }
  await copyFile(join(sourceDir, "desktop-dark.svg"), join(repoRoot, "src", "assets", "amby.svg"))
}

async function generateIos() {
  const outputs = IOS_ICONS.flatMap(([points, scales]) =>
    scales.map((scale) => ({
      pixels: Math.round(points * Number.parseInt(scale, 10)),
      file: `AppIcon-${points === 512 ? "512" : `${points}x${points}`}@${scale}.png`,
    })),
  )
  const files = await render(
    "ios-dark",
    outputs.map(({ pixels }) => pixels),
  )
  await mkdir(join(iconsDir, "ios"), { recursive: true })
  for (const { pixels, file } of outputs) {
    await writeFile(join(iconsDir, "ios", file), files.get(pixels))
  }
}

async function generateAndroid() {
  const scales = Object.values(DENSITIES)
  const launcher = scales.map((scale) => 48 * scale)
  const adaptive = scales.map((scale) => 108 * scale)
  const outputs = [
    ["ic_launcher", await render("desktop-dark", launcher), 48],
    ["ic_launcher_round", await render("android-dark-round", launcher), 48],
    ["ic_launcher_foreground", await render("android-dark-foreground", adaptive), 108],
    ["ic_launcher_default_light", await render("desktop-light", launcher), 48],
    ["ic_launcher_default_light_round", await render("android-light-round", launcher), 48],
    [
      "ic_launcher_default_light_foreground",
      await render("android-light-foreground", adaptive),
      108,
    ],
    ["ic_launcher_monochrome", await render("android-monochrome", adaptive), 108],
  ]
  const xml = ["ic_launcher.xml", "ic_launcher_round.xml", "ic_launcher_default_light.xml"]
  xml.push("ic_launcher_default_light_round.xml")
  const variants = join(variantsDir, "android")
  for (const dir of androidResDirs) {
    for (const [density, scale] of Object.entries(DENSITIES)) {
      await mkdir(join(dir, `mipmap-${density}`), { recursive: true })
      for (const [name, files, points] of outputs) {
        await writeFile(join(dir, `mipmap-${density}`, `${name}.png`), files.get(points * scale))
      }
    }
    if (dir === variants) continue
    await mkdir(join(dir, "mipmap-anydpi-v26"), { recursive: true })
    await mkdir(join(dir, "values"), { recursive: true })
    for (const file of xml) {
      await copyFile(
        join(variants, "mipmap-anydpi-v26", file),
        join(dir, "mipmap-anydpi-v26", file),
      )
    }
    const colors = join("values", "ic_launcher_background.xml")
    await copyFile(join(variants, colors), join(dir, colors))
  }
}

try {
  await generateDesktop()
  await generateIos()
  await generateAndroid()
} finally {
  await rm(temp, { recursive: true, force: true })
}
