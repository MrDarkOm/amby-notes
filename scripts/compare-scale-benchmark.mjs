#!/usr/bin/env node

/**
 * Local, report-only comparison of two run-scale-benchmark.mjs result JSON files.
 * Always exits 0 on valid inputs even when metrics exceed the repeat threshold.
 *
 * Usage: node scripts/compare-scale-benchmark.mjs baseline.json candidate.json [--threshold-percent 10]
 */
import console from "node:console"
import { readFile } from "node:fs/promises"
import process from "node:process"
import { pathToFileURL } from "node:url"

const EXCLUDED_PHASES = new Set(["scale_generate"])
const DEFAULT_THRESHOLD_PERCENT = 10

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isNonNegativeFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

function entryKey(size, phase) {
  return `${size}:${phase}`
}

function sortKeys(items) {
  return items.sort((a, b) => a.size - b.size || a.phase.localeCompare(b.phase))
}

export function parseArguments(argv) {
  const positionals = []
  let thresholdPercent = DEFAULT_THRESHOLD_PERCENT
  let hasThreshold = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--threshold-percent") {
      if (hasThreshold) throw new Error("--threshold-percent specified more than once")
      const value = argv[index + 1]
      if (value === undefined || value.trim() === "")
        throw new Error("--threshold-percent needs a value")
      const parsed = Number(value)
      if (!Number.isFinite(parsed) || parsed < 0)
        throw new Error("--threshold-percent must be a non-negative finite number")
      thresholdPercent = parsed
      hasThreshold = true
      index += 1
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown argument ${arg}`)
    } else {
      positionals.push(arg)
    }
  }

  if (positionals.length !== 2)
    throw new Error(
      "usage: node scripts/compare-scale-benchmark.mjs baseline.json candidate.json [--threshold-percent 10]",
    )

  return {
    baselinePath: positionals[0],
    candidatePath: positionals[1],
    thresholdPercent,
  }
}

export function validateReport(report, label) {
  if (!isPlainObject(report)) throw new Error(`${label}: report must be a JSON object`)
  if (typeof report.profile !== "string" || report.profile.length === 0)
    throw new Error(`${label}: profile must be a non-empty string`)
  if (report.failure != null) throw new Error(`${label}: benchmark failed, repeat the run`)
  if (!Array.isArray(report.results)) throw new Error(`${label}: results must be an array`)

  const seen = new Set()
  const entries = new Map()

  for (let index = 0; index < report.results.length; index += 1) {
    const item = report.results[index]
    const prefix = `${label}: results[${index}]`
    if (!isPlainObject(item)) throw new Error(`${prefix} must be an object`)
    if (!Number.isInteger(item.size) || item.size <= 0)
      throw new Error(`${prefix}.size must be a positive integer`)
    if (typeof item.phase !== "string" || item.phase.length === 0)
      throw new Error(`${prefix}.phase must be a non-empty string`)
    if (!isPlainObject(item.process)) throw new Error(`${prefix}.process must be an object`)
    if (!isNonNegativeFiniteNumber(item.process.wallSeconds))
      throw new Error(`${prefix}.process.wallSeconds must be a non-negative finite number`)
    if (!isNonNegativeFiniteNumber(item.process.peakRssBytes))
      throw new Error(`${prefix}.process.peakRssBytes must be a non-negative finite number`)

    const key = entryKey(item.size, item.phase)
    if (seen.has(key)) throw new Error(`${label}: duplicate entry for ${item.size}/${item.phase}`)
    seen.add(key)

    if (!EXCLUDED_PHASES.has(item.phase)) {
      entries.set(key, {
        size: item.size,
        phase: item.phase,
        wallSeconds: item.process.wallSeconds,
        peakRssBytes: item.process.peakRssBytes,
      })
    }
  }

  return { profile: report.profile, entries }
}

function compareMetric(before, after, thresholdPercent) {
  if (before === 0) {
    if (after === 0) return { before, after, percentChange: 0, flagged: false }
    return { before, after, percentChange: null, flagged: true }
  }
  const percentChange = ((after - before) / before) * 100
  return { before, after, percentChange, flagged: after > before * (1 + thresholdPercent / 100) }
}

export function compareReports(
  baselineReport,
  candidateReport,
  { thresholdPercent = DEFAULT_THRESHOLD_PERCENT } = {},
) {
  const baseline = validateReport(baselineReport, "baseline")
  const candidate = validateReport(candidateReport, "candidate")

  if (baseline.profile !== candidate.profile)
    throw new Error(
      `incompatible profiles: baseline is "${baseline.profile}", candidate is "${candidate.profile}"`,
    )

  const comparisons = []
  const onlyInBaseline = []
  const onlyInCandidate = []

  for (const [key, baseEntry] of baseline.entries) {
    const candEntry = candidate.entries.get(key)
    if (!candEntry) {
      onlyInBaseline.push({ size: baseEntry.size, phase: baseEntry.phase })
      continue
    }
    comparisons.push({
      size: baseEntry.size,
      phase: baseEntry.phase,
      wallSeconds: compareMetric(baseEntry.wallSeconds, candEntry.wallSeconds, thresholdPercent),
      peakRssBytes: compareMetric(baseEntry.peakRssBytes, candEntry.peakRssBytes, thresholdPercent),
    })
  }

  for (const [key, candEntry] of candidate.entries) {
    if (!baseline.entries.has(key))
      onlyInCandidate.push({ size: candEntry.size, phase: candEntry.phase })
  }

  if (comparisons.length === 0)
    throw new Error("no overlapping (size, phase) entries after excluding scale_generate")

  sortKeys(comparisons)
  sortKeys(onlyInBaseline)
  sortKeys(onlyInCandidate)

  const flaggedCount = comparisons.reduce(
    (count, row) => count + (row.wallSeconds.flagged ? 1 : 0) + (row.peakRssBytes.flagged ? 1 : 0),
    0,
  )

  return {
    profile: baseline.profile,
    thresholdPercent,
    comparisons,
    onlyInBaseline,
    onlyInCandidate,
    flaggedCount,
  }
}

function formatPercent(percentChange) {
  if (percentChange === null) return "n/a"
  const sign = percentChange > 0 ? "+" : ""
  return `${sign}${percentChange.toFixed(1)}%`
}

function formatMetric(label, metric, formatValue) {
  const status = metric.flagged ? " [REPEAT]" : ""
  return `  ${label.padEnd(13)} ${formatValue(metric.before)} -> ${formatValue(metric.after)} (${formatPercent(metric.percentChange)})${status}`
}

function formatBytes(bytes) {
  return `${(bytes / 1e6).toFixed(1)} MB`
}

function formatSeconds(seconds) {
  return `${seconds.toFixed(2)} s`
}

function formatKeyList(items) {
  return items.map((item) => `${item.size}/${item.phase}`).join(", ")
}

export function formatComparison(result) {
  const lines = [
    `Scale benchmark comparison (profile=${result.profile}, threshold=${result.thresholdPercent}%, matched=${result.comparisons.length}, flagged=${result.flaggedCount})`,
    "",
  ]

  for (const row of result.comparisons) {
    lines.push(`${String(row.size).padEnd(7)} ${row.phase}`)
    lines.push(formatMetric("wallSeconds", row.wallSeconds, formatSeconds))
    lines.push(formatMetric("peakRssBytes", row.peakRssBytes, formatBytes))
  }

  if (result.onlyInBaseline.length > 0 || result.onlyInCandidate.length > 0) {
    lines.push("")
    lines.push("Partial overlap:")
    if (result.onlyInBaseline.length > 0)
      lines.push(
        `  Only in baseline (${result.onlyInBaseline.length}): ${formatKeyList(result.onlyInBaseline)}`,
      )
    if (result.onlyInCandidate.length > 0)
      lines.push(
        `  Only in candidate (${result.onlyInCandidate.length}): ${formatKeyList(result.onlyInCandidate)}`,
      )
  }

  lines.push("")
  lines.push(
    result.flaggedCount > 0
      ? `Report-only: ${result.flaggedCount} metric(s) exceeded threshold; repeat those phases to confirm.`
      : "Report-only: no metrics exceeded threshold.",
  )
  return lines.join("\n")
}

async function readJsonFile(path, label) {
  let raw
  try {
    raw = await readFile(path, "utf8")
  } catch (error) {
    throw new Error(`${label}: cannot read ${path}: ${error.message}`, { cause: error })
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new Error(`${label}: invalid JSON in ${path}: ${error.message}`, { cause: error })
  }
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const options = parseArguments(argv)
    const [baseline, candidate] = await Promise.all([
      readJsonFile(options.baselinePath, "baseline"),
      readJsonFile(options.candidatePath, "candidate"),
    ])
    const comparison = compareReports(baseline, candidate, {
      thresholdPercent: options.thresholdPercent,
    })
    console.log(formatComparison(comparison))
  } catch (error) {
    console.error(`Error: ${error.message}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
