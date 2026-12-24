import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearLogEntries,
  configureLogger,
  getLogEntries,
  getLoggerStatus,
  logger,
  subscribeToLogs,
  type LogEntry,
} from "./logger"

describe("logger", () => {
  afterEach(() => vi.restoreAllMocks())
  beforeEach(() => {
    clearLogEntries()
    configureLogger({ enabled: false, logLevel: "info", logToFile: false })
  })

  it("buffers log entries in memory with timestamps and levels", () => {
    logger.info("frontend_started", { version: "1.0" })
    logger.warn("watcher.refresh_failed", { key: "abc" })
    logger.error("storage.read_file", { status: 500 })

    const entries = getLogEntries()
    expect(entries).toHaveLength(3)

    expect(entries[0].event).toBe("frontend_started")
    expect(entries[0].level).toBe("info")
    expect(entries[0].metadata?.version).toBeUndefined()

    expect(entries[1].event).toBe("watcher.refresh_failed")
    expect(entries[1].level).toBe("warn")

    expect(entries[2].event).toBe("storage.read_file")
    expect(entries[2].level).toBe("error")
  })

  it("supports subscription to new log entries", () => {
    const received: LogEntry[] = []
    const unsubscribe = subscribeToLogs((entry) => received.push(entry))

    logger.info("frontend_started")
    logger.error("storage.read_file")

    expect(received).toHaveLength(2)
    expect(received[0].event).toBe("frontend_started")
    expect(received[1].event).toBe("storage.read_file")

    unsubscribe()
    logger.info("watcher.event_received")
    expect(received).toHaveLength(2)
  })

  it("clears entries when clearLogEntries is called", () => {
    logger.info("frontend_started")
    logger.info("watcher.event_received")
    expect(getLogEntries()).toHaveLength(2)

    clearLogEntries()
    expect(getLogEntries()).toHaveLength(0)
  })

  it("advances the clear revision for subscribers in other windows", () => {
    const before = getLoggerStatus().clearRevision
    clearLogEntries()
    expect(getLoggerStatus().clearRevision).toBe(before + 1)
  })

  it("keeps only privacy-filtered fields", () => {
    logger.info("frontend_started", { user: "tester" })
    const exported = JSON.stringify(getLogEntries())
    expect(exported).toContain('"event":"frontend_started"')
    expect(exported).not.toContain("tester")
  })

  it("applies the disabled-mode minimum threshold before buffering", () => {
    configureLogger({ enabled: false, logLevel: "debug" })
    logger.debug("frontend_started")
    logger.info("frontend_started")
    expect(getLogEntries().map((entry) => entry.event)).toEqual(["frontend_started"])
    configureLogger({ enabled: false, logLevel: "warn" })
    logger.info("frontend_started")
    logger.warn("watcher.refresh_failed")
    expect(getLogEntries().map((entry) => entry.event)).toEqual([
      "frontend_started",
      "watcher.refresh_failed",
    ])
  })

  it("deduplicates structured events using their stable event ids", () => {
    const id = "evt_550e8400-e29b-41d4-a716-446655440000"
    const event = {
      id,
      timestamp: "2026-09-27T08:00:00.000Z",
      level: "info" as const,
      event: "index.refresh",
      source: "backend" as const,
      metadata: { count: 2 },
    }
    logger.record(event)
    logger.record(event)
    expect(getLogEntries().filter((entry) => entry.id === id)).toHaveLength(1)
  })

  it("records external log entries via logger.record", () => {
    logger.record({
      level: "warn",
      event: "watcher.refresh_failed",
      source: "backend",
      metadata: { durationMs: 450 },
    })

    const entries = getLogEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0].source).toBe("backend")
    expect(entries[0].event).toBe("watcher.refresh_failed")
  })

  it("keeps the memory buffer capped under sustained traffic", () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    configureLogger({ enabled: true, logLevel: "debug", logToFile: false })
    for (let index = 0; index < 10_000; index += 1) {
      logger.info("watcher.event_received", { count: index })
    }
    expect(getLoggerStatus().buffered).toBe(1000)
    expect(getLoggerStatus().dropped).toBe(9000)
  })
})
