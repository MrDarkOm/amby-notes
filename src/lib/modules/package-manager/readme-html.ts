import MarkdownIt from "markdown-it"

/**
 * Renders a plugin's README (untrusted, from GitHub) for the store's details pane.
 * Raw HTML is escaped, images become their alt text (remote images are blocked by the CSP
 * anyway), and every link is an absolute https URL that the caller opens in the browser.
 */
export function renderPluginReadme(markdown: string, repo: string): string {
  const md = new MarkdownIt({ html: false, linkify: true })
  const base = `https://github.com/${repo}/blob/HEAD/`

  md.renderer.rules.image = (tokens, idx) => {
    const alt = tokens[idx].content.trim()
    return alt ? `<span class="amby-readme-image-alt">${md.utils.escapeHtml(alt)}</span>` : ""
  }

  const defaultLinkOpen =
    md.renderer.rules.link_open ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const href = resolveReadmeLink(String(token.attrGet("href") ?? ""), base)
    if (href) {
      token.attrSet("href", href)
      token.attrSet("data-readme-link", "")
    } else {
      token.attrs = null
    }
    return defaultLinkOpen(tokens, idx, options, env, self)
  }

  return md.render(markdown)
}

function resolveReadmeLink(href: string, base: string): string | null {
  if (!href || href.startsWith("#")) return null
  try {
    const url = new URL(href, base)
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null
  } catch {
    return null
  }
}
