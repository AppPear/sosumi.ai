import { getRandomUserAgent, NotFoundError } from "../fetch"
import { fetchJSONData, renderFromJSON } from "../reference"
import type { AppleDocJSON, ContentItem } from "../types"
import { normalizeDocumentationPath } from "../url"
import type { SampleCodeDetails, SampleCodeMetadata } from "./types"

const SAMPLE_PAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const REQUEST_ATTEMPTS = 3
const INITIAL_BACKOFF_MS = 250

interface CacheEntry<T> {
  expiresAt: number
  value: T
}

const samplePageCache = new Map<string, CacheEntry<SampleCodeDetails>>()

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function fetchJsonWithRetry(url: string): Promise<AppleDocJSON> {
  let lastError: unknown

  for (let attempt = 0; attempt < REQUEST_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": getRandomUserAgent(),
          Accept: "application/json",
          "Cache-Control": "no-cache",
        },
      })

      if (response.ok) {
        return (await response.json()) as AppleDocJSON
      }

      if (response.status === 404) {
        throw new NotFoundError(`Apple sample page not found at ${url}`)
      }

      if (response.status === 429 || response.status >= 500) {
        throw new Error(`Retryable upstream error: ${response.status} ${response.statusText}`)
      }

      throw new Error(`Failed to fetch JSON: ${response.status} ${response.statusText}`)
    } catch (error) {
      lastError = error
      if (error instanceof NotFoundError || attempt === REQUEST_ATTEMPTS - 1) {
        throw error
      }
      await wait(INITIAL_BACKOFF_MS * 2 ** attempt)
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Failed to fetch Apple sample JSON")
}

function extractPlainText(content: ContentItem[] | undefined): string {
  if (!content || content.length === 0) return ""

  const pieces: string[] = []

  const stack = [...content]
  while (stack.length > 0) {
    const item = stack.shift()
    if (!item) continue

    if (item.type === "text" && typeof item.text === "string") {
      pieces.push(item.text)
    }

    if (Array.isArray(item.inlineContent)) {
      stack.unshift(...item.inlineContent)
    }

    if (Array.isArray(item.content)) {
      stack.unshift(...item.content)
    }
  }

  return pieces.join(" ").replace(/\s+/g, " ").trim()
}

function normalizeSamplePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) {
    throw new Error("Sample path cannot be empty")
  }

  if (trimmed.startsWith("/documentation/")) {
    const normalized = normalizeDocumentationPath(trimmed.replace("/documentation/", ""))
    return `/documentation/${normalized}`
  }

  return `/documentation/${normalizeDocumentationPath(trimmed)}`
}

function resolveSourceFromJson(jsonData: AppleDocJSON): {
  hasSource: boolean
  sourceDownloadUrl?: string
  sourceChecksum?: string
} {
  const sampleDownload = (jsonData as { sampleCodeDownload?: { action?: { identifier?: string } } })
    .sampleCodeDownload

  const actionIdentifier = sampleDownload?.action?.identifier
  if (!actionIdentifier || !jsonData.references) {
    return { hasSource: false }
  }

  const rawRef = jsonData.references[actionIdentifier] as
    | { type?: string; url?: string; checksum?: string }
    | undefined
  if (!rawRef?.url) {
    return { hasSource: false }
  }

  return {
    hasSource: rawRef.type === "download" || !!rawRef.url,
    sourceDownloadUrl: rawRef.url,
    sourceChecksum: rawRef.checksum,
  }
}

function buildLastSeenHash(
  path: string,
  language: string,
  sourceChecksum: string | undefined,
  title: string,
): string {
  if (sourceChecksum) {
    return sourceChecksum
  }

  const hashInput = `${path}|${language}|${title}`
  let hash = 0
  for (let i = 0; i < hashInput.length; i += 1) {
    hash = (hash << 5) - hash + hashInput.charCodeAt(i)
    hash |= 0
  }
  return `meta-${Math.abs(hash)}`
}

export async function fetchAppleSampleCode(path: string): Promise<SampleCodeDetails> {
  const normalizedPath = normalizeSamplePath(path)
  const cached = samplePageCache.get(normalizedPath)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  const jsonData = await fetchJSONData(normalizedPath)
  const sourceUrl = `https://developer.apple.com${normalizedPath}`
  const markdown = await renderFromJSON(jsonData, sourceUrl)

  const title = jsonData.metadata?.title ?? "Untitled sample"
  const abstract = extractPlainText(jsonData.abstract)
  const frameworks =
    (jsonData.metadata as { modules?: Array<{ name?: string }> } | undefined)?.modules
      ?.map((moduleItem) => moduleItem.name || "")
      .filter(Boolean) ?? []
  const framework = frameworks[0] || normalizedPath.split("/")[2] || "unknown"
  const platforms = jsonData.metadata?.platforms?.map((platform) => platform.name) ?? []
  const language = jsonData.identifier?.interfaceLanguage || "swift"
  const sampleId = jsonData.identifier?.url || normalizedPath
  const source = resolveSourceFromJson(jsonData)

  const metadata: SampleCodeMetadata = {
    sampleId,
    path: normalizedPath,
    title,
    abstract,
    framework,
    frameworks,
    platforms,
    language,
    hasSource: source.hasSource,
    sourceDownloadUrl: source.sourceDownloadUrl,
    sourceChecksum: source.sourceChecksum,
    lastSeenHash: buildLastSeenHash(normalizedPath, language, source.sourceChecksum, title),
  }

  const details: SampleCodeDetails = {
    metadata,
    markdown,
    raw: jsonData,
  }

  samplePageCache.set(normalizedPath, {
    value: details,
    expiresAt: Date.now() + SAMPLE_PAGE_TTL_MS,
  })

  return details
}

export function getSamplePageCacheSize(): number {
  return samplePageCache.size
}

export function clearSamplePageCache() {
  samplePageCache.clear()
}
