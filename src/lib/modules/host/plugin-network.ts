import type {
  PluginHttpError,
  PluginHttpRequest,
  PluginHttpResponse,
} from "@/lib/storage/plugin-port"
import type { Result } from "@/lib/storage/ipc-result"
import { errorType, logger } from "@/lib/logger"
import { PluginApiError, type PluginApiErrorCode } from "./plugin-error"

export interface PluginFetchOptions {
  /** "GET" when omitted. */
  method?: string
  headers?: HeadersInit
  /** Text, bytes, a Blob, URLSearchParams or FormData; the content type is set as `fetch` does. */
  body?: BodyInit | null
  signal?: AbortSignal
  /** For the whole request, 30 seconds when omitted, 5 minutes at most. */
  timeoutMs?: number
}

export interface PluginNetworkApi {
  /**
   * Like the web `fetch`, but to any http or https address: Amby makes the request, so the server
   * needs no CORS headers. Resolves with any HTTP status. No cookies are kept between requests.
   * Up to 25 MB each way; the answer arrives whole, not as a stream.
   */
  fetch: (url: string | URL, options?: PluginFetchOptions) => Promise<Response>
}

/** The system side: sends one request and can stop it by its ID. */
export interface PluginHttpTransport {
  request: (request: PluginHttpRequest) => Promise<Result<PluginHttpResponse, PluginHttpError>>
  cancel: (id: string) => Promise<void>
}

const MAX_BODY_BYTES = 25 * 1024 * 1024
/** Statuses a `Response` cannot carry a body with. */
const EMPTY_STATUSES = new Set([204, 205, 304])

const FAILURES: Record<PluginHttpError, [PluginApiErrorCode, string]> = {
  invalidRequest: [
    "invalidArgument",
    "The address, method or a header of the request is not allowed",
  ],
  tooLarge: ["tooLarge", "Requests and answers are limited to 25 MB"],
  timeout: ["timeout", "The server did not answer in time"],
  cancelled: ["cancelled", "The request was cancelled"],
  network: ["network", "The server could not be reached"],
}

function failure(kind: PluginHttpError): PluginApiError {
  const [code, message] = FAILURES[kind]
  return new PluginApiError(code, message)
}

function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function toRequest(
  url: string | URL,
  options: PluginFetchOptions,
): Promise<PluginHttpRequest> {
  const { method = "GET", body, timeoutMs } = options
  if (timeoutMs !== undefined && !(timeoutMs > 0)) throw failure("invalidRequest")
  let headers: Headers
  try {
    headers = new Headers(options.headers)
  } catch {
    throw failure("invalidRequest")
  }
  let bodyBase64: string | null = null
  if (body !== undefined && body !== null) {
    // A Response turns every kind of body into bytes and names its content type.
    const packed = new Response(body)
    const bytes = new Uint8Array(await packed.arrayBuffer())
    if (bytes.length > MAX_BODY_BYTES) throw failure("tooLarge")
    const type = packed.headers.get("content-type")
    if (type && !headers.has("content-type")) headers.set("content-type", type)
    bodyBase64 = toBase64(bytes)
  }
  return {
    id: crypto.randomUUID(),
    url: String(url),
    method: method.toUpperCase(),
    headers: [...headers.entries()],
    bodyBase64,
    timeoutMs: timeoutMs === undefined ? null : Math.min(Math.ceil(timeoutMs), 300_000),
  }
}

function toResponse({ status, headers, url, bodyBase64 }: PluginHttpResponse): Response {
  // An informational or unknown status does not fit a Response.
  if (status < 200 || status > 599) throw failure("network")
  const response = new Response(EMPTY_STATUSES.has(status) ? null : fromBase64(bodyBase64), {
    status,
    headers,
  })
  Object.defineProperty(response, "url", { value: url })
  return response
}

export function createPluginNetworkApi(gate: {
  /** Null where there is no system side (the browser build). */
  transport: PluginHttpTransport | null
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}): PluginNetworkApi {
  return {
    fetch: async (url, options = {}) => {
      const { transport, lifetime } = gate
      if (!transport) {
        throw new PluginApiError("unavailable", "Web requests need the Amby app")
      }
      const { signal } = options
      const stopped = () => lifetime.aborted || signal?.aborted
      if (stopped()) throw failure("cancelled")
      const request = await toRequest(url, options)
      if (stopped()) throw failure("cancelled")

      let stop = () => {}
      const cancelled = new Promise<never>((_resolve, reject) => {
        stop = () => {
          transport.cancel(request.id).catch((error: unknown) => {
            // The caller is answered already; the request itself ends on its timeout.
            logger.debug("module_host.plugin_request_cancel_failed", {
              errorType: errorType(error),
            })
          })
          reject(failure("cancelled"))
        }
      })
      signal?.addEventListener("abort", stop, { once: true })
      lifetime.addEventListener("abort", stop, { once: true })
      try {
        const result = await Promise.race([transport.request(request), cancelled])
        if (result.status === "error") throw failure(result.error)
        return toResponse(result.data)
      } catch (error) {
        throw error instanceof PluginApiError ? error : failure("network")
      } finally {
        signal?.removeEventListener("abort", stop)
        lifetime.removeEventListener("abort", stop)
      }
    },
  }
}
