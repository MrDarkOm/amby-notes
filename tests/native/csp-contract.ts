// The content security policy as the packaged WebView applies it: Tauri adds nonces to the
// configured text, so reading `tauri.conf.json` alone does not prove what is enforced. Every
// address is on this computer; nothing here can leave it even if the policy fails.

const localServer = () =>
  (window as unknown as { __AMBY_NATIVE_AI_URL__: string }).__AMBY_NATIVE_AI_URL__ + "/api/tags"

// Use a loopback address on a port outside the browser’s restricted list.
const REMOTE = "https://127.0.0.1:49197"
const REPORT_WAIT_MS = 500
// A busy machine can report the refusal of a media address later than that.
const EXPECTED_REPORT_WAIT_MS = 10_000

/** The addresses the policy refused while `action` ran, with the directive that refused each.
 * With `expected`, waits until that address is refused, up to the longer limit. */
async function refusals(action: () => unknown, expected?: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const listen = (event: SecurityPolicyViolationEvent) =>
    found.set(event.blockedURI, event.effectiveDirective)
  document.addEventListener("securitypolicyviolation", listen)
  try {
    await action()
    const end = performance.now() + (expected ? EXPECTED_REPORT_WAIT_MS : REPORT_WAIT_MS)
    while (performance.now() < end && !(expected && refusedAt(found, expected))) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  } finally {
    document.removeEventListener("securitypolicyviolation", listen)
  }
  return found
}

function refusedAt(found: Map<string, string>, address: string): boolean {
  // Some engines report only the origin of a refused address.
  return [...found.keys()].some((uri) => uri === address || uri === new URL(address).origin)
}

const REMOTE_ELEMENTS: Record<string, (address: string) => string> = {
  image: (address) => `<img src="${address}">`,
  picture: (address) => `<picture><source srcset="${address}"><img src="data:,"></picture>`,
  video: (address) => `<video preload="auto" src="${address}"></video>`,
  audio: (address) => `<audio preload="auto" src="${address}"></audio>`,
  frame: (address) => `<iframe src="${address}"></iframe>`,
  stylesheet: (address) => `<link rel="stylesheet" href="${address}">`,
}

export const nativeCspCases: Array<{ name: string; run: () => Promise<void> }> = [
  {
    name: "The desktop WebView lets page code reach this computer and HTTPS, not plain HTTP elsewhere",
    async run() {
      // The answer is opaque (the server sends no CORS headers); that it arrived is enough.
      await fetch(localServer(), { mode: "no-cors", signal: AbortSignal.timeout(5000) })
      const allowed = await refusals(() => {
        void fetch(`${REMOTE}/data`, { signal: AbortSignal.timeout(2000) }).catch(() => undefined)
        void new FontFace("Probe", `url("${REMOTE}/font.woff2")`).load().catch(() => undefined)
      })
      if (allowed.size) throw new Error(`Refused: ${JSON.stringify([...allowed])}`)
      // 127.0.0.2 is this computer too, but the policy names 127.0.0.1 and localhost only.
      const plain = "http://127.0.0.2:49197/data"
      const refused = await refusals(() => {
        void fetch(plain, { signal: AbortSignal.timeout(2000) }).catch(() => undefined)
      }, plain)
      if (!refusedAt(refused, plain)) throw new Error("Plain HTTP was not refused")
    },
  },
  {
    name: "The desktop WebView refuses remote pictures, media, frames, styles and scripts",
    async run() {
      const holder = document.createElement("div")
      document.body.append(holder)
      try {
        for (const [kind, html] of Object.entries(REMOTE_ELEMENTS)) {
          const address = `${REMOTE}/${kind}`
          const found = await refusals(() => {
            holder.innerHTML = html(address)
            holder.querySelector<HTMLMediaElement>("video,audio")?.load()
          }, address)
          if (!refusedAt(found, address)) throw new Error(`${kind} was not refused`)
        }
        // A server that does answer: open to `fetch`, still closed to a picture.
        const picture = localServer()
        const found = await refusals(
          () => (holder.innerHTML = REMOTE_ELEMENTS.image(picture)),
          picture,
        )
        if (!refusedAt(found, picture)) throw new Error("A local picture was not refused")

        const address = `${REMOTE}/script.js`
        const script = document.createElement("script")
        script.src = address
        const scripts = await refusals(() => holder.append(script), address)
        if (!refusedAt(scripts, address)) throw new Error("A script was not refused")
      } finally {
        holder.remove()
      }
    },
  },
]
