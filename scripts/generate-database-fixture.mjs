#!/usr/bin/env node

/**
 * Generate a deterministic, disposable Amby database fixture.
 * The script never accepts or reads a vault path. Its output is restricted to
 * a disposable directory below the system temporary directory.
 */
import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const sizes = new Set([10000, 50000, 100000])
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

function idFor(index) {
  let value = BigInt(index + 1)
  let suffix = ""
  while (suffix.length < 16) {
    suffix = alphabet[Number(value & 31n)] + suffix
    value >>= 5n
  }
  return "01J0000000" + suffix
}

function argument(name, fallback) {
  const index = globalThis.process.argv.indexOf(name)
  return index < 0 ? fallback : globalThis.process.argv[index + 1]
}

/**
 * The header lines of one value, as the app writes them (`format/frontmatter_values.rs`): options by
 * name, a date as its start, a decimal that is not a whole number as text, and no key for an empty value.
 */
function yamlLines(property, value) {
  const key = property.name
  const optionName = (optionId) =>
    property.config.options.find((option) => option.id === optionId).name
  const list = (items) => [key + ":", ...items.map((item) => "- " + JSON.stringify(item))]
  switch (value.type) {
    case "text":
      return value.value.trim() ? [key + ": " + JSON.stringify(value.value)] : []
    case "number":
      return [
        key +
          ": " +
          (/^-?\d+$/.test(value.decimal) ? value.decimal : JSON.stringify(value.decimal)),
      ]
    case "checkbox":
      return [key + ": " + value.checked]
    case "date":
      return [key + ": " + JSON.stringify(value.start)]
    case "select":
      return [key + ": " + JSON.stringify(optionName(value.optionId))]
    case "multiSelect":
      return list(value.optionIds.map(optionName))
    case "relation":
      return list(value.targetNoteIds)
    default:
      throw new Error("no header form for " + value.type)
  }
}

/** Writes `size` rows into `output`. Also used with a few rows by a test in amby-core. */
export async function writeDatabaseFixture({ output, size, propertyCount }) {
  if (!basename(output).startsWith("amby-db-fixture-") || !output.startsWith(resolve(tmpdir()))) {
    throw new Error("output must be a disposable directory under the system temporary directory")
  }

  const databaseId = idFor(900000)
  const viewIds = [900001, 900002, 900003, 900004].map(idFor)
  const propertyIds = Array.from({ length: propertyCount }, function (_, index) {
    return idFor(100000 + index)
  })
  const optionIds = Array.from({ length: 8 }, function (_, index) {
    return idFor(200000 + index)
  })
  const databasePath = join(output, "Characters")
  await mkdir(databasePath, { recursive: true })

  const properties = [
    {
      type: "text",
      id: propertyIds[0],
      name: "Description",
      pageVisibility: "alwaysShow",
      config: { multiline: true },
    },
    {
      type: "number",
      id: propertyIds[1],
      name: "Power",
      pageVisibility: "alwaysShow",
      config: { format: "number", currency: null },
    },
    {
      type: "checkbox",
      id: propertyIds[2],
      name: "Active",
      pageVisibility: "alwaysShow",
      config: {},
    },
    {
      type: "date",
      id: propertyIds[3],
      name: "Created",
      pageVisibility: "alwaysShow",
      config: { includeTime: false, allowRange: false },
    },
  ]
    .concat(
      Array.from({ length: 6 }, function (_, index) {
        return {
          type: index % 2 ? "multiSelect" : "select",
          id: propertyIds[index + 4],
          name: "Option " + (index + 1),
          pageVisibility: "hideWhenEmpty",
          config: {
            options: optionIds.map(function (id, optionIndex) {
              return {
                id,
                name: "Option " + (optionIndex + 1),
                color: ["#f97316", "#22c55e", "#3b82f6", "#a855f7"][optionIndex % 4],
              }
            }),
          },
        }
      }),
    )
    .concat([
      {
        type: "relation",
        id: propertyIds[10],
        name: "World",
        pageVisibility: "alwaysShow",
        config: { targetDatabaseId: databaseId, maxItems: null, inversePropertyId: null },
      },
    ])
    .concat(
      Array.from({ length: 9 }, function (_, index) {
        return {
          type: "text",
          id: propertyIds[index + 11],
          name: "Text " + (index + 1),
          pageVisibility: "hideWhenEmpty",
          config: { multiline: false },
        }
      }),
    )

  // Wide variant: 40 more properties of mixed types, including relations, a formula and a rollup.
  for (let extra = 0; extra < propertyCount - 20; extra += 1) {
    const id = propertyIds[20 + extra]
    const name = "Extra " + (extra + 1)
    const base = { id, name, pageVisibility: "hideWhenEmpty" }
    if (extra < 8) {
      properties.push({ ...base, type: "number", config: { format: "number", currency: null } })
    } else if (extra < 14) {
      properties.push({ ...base, type: "checkbox", config: {} })
    } else if (extra < 20) {
      properties.push({ ...base, type: "date", config: { includeTime: false, allowRange: false } })
    } else if (extra < 28) {
      properties.push({ ...base, type: "text", config: { multiline: false } })
    } else if (extra < 36) {
      properties.push({
        ...base,
        type: "multiSelect",
        config: {
          options: optionIds.map(function (optionId, optionIndex) {
            return { id: optionId, name: "Option " + (optionIndex + 1), color: "#3b82f6" }
          }),
        },
      })
    } else if (extra < 38) {
      properties.push({
        ...base,
        type: "relation",
        config: { targetDatabaseId: databaseId, maxItems: null, inversePropertyId: null },
      })
    } else if (extra === 38) {
      properties.push({
        ...base,
        type: "formula",
        config: {
          version: 1,
          expression: "Power * 2",
          resultType: "number",
          dependencies: [propertyIds[1]],
        },
      })
    } else {
      properties.push({
        ...base,
        type: "rollup",
        config: {
          relationPropertyId: propertyIds[10],
          targetPropertyId: propertyIds[1],
          aggregation: "sum",
        },
      })
    }
  }

  // Each stored property is read from the note header under its own name; computed ones have no key.
  for (const property of properties) {
    property.yamlBinding =
      property.type === "formula" || property.type === "rollup"
        ? null
        : { key: property.name, direction: "twoWay" }
  }

  const views = []
  for (let index = 0; index < viewIds.length; index += 1) {
    const viewId = viewIds[index]
    const fields = [
      { field: { kind: "system", field: "title" }, visible: true, width: null, frozen: true },
    ].concat(
      properties.slice(0, 4).map(function (property) {
        return {
          field: { kind: "property", propertyId: property.id },
          visible: true,
          width: null,
          frozen: false,
        }
      }),
    )
    views.push({
      format: "amby-database-view",
      formatVersion: 1,
      databaseId,
      viewId,
      name: ["All characters", "Active", "By world", "Gallery"][index],
      layout: ["table", "table", "board", "gallery"][index],
      openMode: "sidePeek",
      subitemsMode: "nested",
      density: "default",
      fields,
      filter:
        index === 1
          ? {
              kind: "condition",
              field: { kind: "property", propertyId: propertyIds[2] },
              operator: "equals",
              value: true,
            }
          : null,
      sorts: [{ field: { kind: "system", field: "title" }, direction: "asc", nulls: "last" }],
      group:
        index === 2
          ? { field: { kind: "property", propertyId: propertyIds[4] }, emptyLabel: "No option" }
          : null,
      manualOrder: [],
      aggregates: [],
      layoutConfig: {},
    })
  }

  await writeFile(
    join(databasePath, "Characters.json"),
    JSON.stringify(
      {
        format: "amby-database",
        formatVersion: 2,
        containerKind: "standalone",
        databaseId,
        name: "Characters",
        icon: "🧙",
        cover: null,
        locked: false,
        membership: { kind: "filesystem-descendants", recursive: true },
        properties,
        viewOrder: viewIds,
        defaultViewId: viewIds[0],
        templateOrder: [],
        defaultTemplateId: null,
        views,
        templates: [],
      },
      null,
      2,
    ) + "\n",
  )

  for (let index = 0; index < size; index += 1) {
    const noteId = idFor(index)
    const title = index % 17 === 0 ? "Алекс" : "Character " + String(index + 1).padStart(6, "0")
    const selectedOptions =
      index % 10 === 0
        ? [optionIds[index % optionIds.length], optionIds[(index + 1) % optionIds.length]]
        : [optionIds[index % optionIds.length]]
    const values = {
      [propertyIds[0]]: { type: "text", value: "Unicode: Мир " + (index % 11) + " — " + title },
      [propertyIds[1]]: {
        type: "number",
        decimal: String(index % 1000) + "." + String(index % 1000).padStart(3, "0"),
      },
      [propertyIds[2]]: { type: "checkbox", checked: index % 3 !== 0 },
      [propertyIds[3]]: {
        type: "date",
        start: "2026-" + String((index % 12) + 1).padStart(2, "0") + "-15",
        end: null,
        timeZone: null,
      },
      [propertyIds[4]]: { type: "select", optionId: optionIds[index % optionIds.length] },
      [propertyIds[5]]: { type: "multiSelect", optionIds: selectedOptions },
      [propertyIds[6]]: { type: "select", optionId: optionIds[index % optionIds.length] },
      [propertyIds[7]]: { type: "multiSelect", optionIds: selectedOptions },
      [propertyIds[8]]: { type: "select", optionId: optionIds[index % optionIds.length] },
      [propertyIds[9]]: { type: "multiSelect", optionIds: selectedOptions },
      [propertyIds[10]]: { type: "relation", targetNoteIds: [idFor(index % size)] },
    }
    for (const propertyId of propertyIds.slice(11, 20)) {
      values[propertyId] = { type: "text", value: index % 5 === 0 ? "Value " + index : "" }
    }
    for (let extra = 0; extra < propertyCount - 20; extra += 1) {
      const id = propertyIds[20 + extra]
      if (extra < 8) values[id] = { type: "number", decimal: String((index + extra) % 500) + ".5" }
      else if (extra < 14) values[id] = { type: "checkbox", checked: (index + extra) % 2 === 0 }
      else if (extra < 20) {
        values[id] = {
          type: "date",
          start: "2026-06-" + String((extra % 28) + 1).padStart(2, "0"),
          end: null,
          timeZone: null,
        }
      } else if (extra < 28)
        values[id] = { type: "text", value: "Extra text " + extra + " row " + index }
      else if (extra < 36) values[id] = { type: "multiSelect", optionIds: selectedOptions }
      else if (extra < 38)
        values[id] = { type: "relation", targetNoteIds: [idFor((index + extra) % size)] }
      // Formula and rollup values are computed by the projection, not stored.
    }
    const header = ["amby-id: " + noteId, "amby-title: " + JSON.stringify(title)]
    for (const property of properties) {
      const value = values[property.id]
      if (value) header.push(...yamlLines(property, value))
    }
    const note =
      "---\n" + header.join("\n") + "\n---\n# " + title + "\n\nFixture row " + (index + 1) + ".\n"
    await writeFile(join(databasePath, title.replaceAll("/", "-") + "-" + noteId + ".md"), note)
  }

  return { databaseId, properties: properties.length, views: viewIds.length }
}

async function main() {
  const size = Number(argument("--size", "10000"))
  if (!sizes.has(size)) throw new Error("--size must be one of 10000, 50000, or 100000")

  // The default 20-property layout is unchanged; `--properties 60` adds a wide variant.
  const propertyCount = Number(argument("--properties", "20"))
  if (propertyCount !== 20 && propertyCount !== 60) throw new Error("--properties must be 20 or 60")

  const requestedOutput = argument("--output", null)
  const output = requestedOutput
    ? resolve(requestedOutput)
    : await mkdtemp(join(tmpdir(), "amby-db-fixture-"))
  const written = await writeDatabaseFixture({ output, size, propertyCount })

  globalThis.console.log(
    JSON.stringify(
      {
        output,
        databaseId: written.databaseId,
        size,
        properties: written.properties,
        views: written.views,
        duplicateTitleEvery: 17,
        multiValueEvery: 10,
        relation: "self",
        seed: 1,
      },
      null,
      2,
    ),
  )
}

const script = globalThis.process.argv[1]
if (script && realpathSync(script) === fileURLToPath(import.meta.url)) await main()
