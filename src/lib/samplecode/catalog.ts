import { getRandomUserAgent } from "../fetch"
import { normalizeDocumentationPath } from "../url"
import { fetchAppleSampleCode } from "./fetch"
import type {
  SampleCatalog,
  SampleCatalogReference,
  SampleCodeSearchFilters,
  SampleCodeSearchResult,
} from "./types"

const SAMPLE_CATALOG_URL =
  "https://developer.apple.com/tutorials/data/documentation/samplecode.json"
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000
const MAX_SOURCE_PROBE_RESULTS = 10

interface CacheEntry<T> {
  expiresAt: number
  value: T
}

const catalogCache: { entry?: CacheEntry<SampleCatalog> } = {}

function parseAbstract(value: unknown): string {
  if (!Array.isArray(value)) return ""
  return value
    .map((item) => {
      if (
        typeof item === "object" &&
        item !== null &&
        "text" in item &&
        typeof (item as { text?: unknown }).text === "string"
      ) {
        return (item as { text: string }).text
      }
      return ""
    })
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
}

function parseFrameworkFromPath(path: string): string {
  const parts = path.split("/").filter(Boolean)
  if (parts.length >= 2) {
    return parts[1]
  }
  return "unknown"
}

function coerceBooleanFilter(value: boolean | undefined, expected: boolean): boolean {
  return value === undefined || value === expected
}

function scoreText(queryTokens: string[], haystack: string): number {
  const lower = haystack.toLowerCase()
  let score = 0

  for (const token of queryTokens) {
    if (!token) continue

    if (lower.includes(token)) {
      score += 4
    }

    if (lower.startsWith(token)) {
      score += 2
    }
  }

  return score
}

function buildSearchableText(sample: SampleCatalogReference): string {
  return [sample.title, sample.abstract, sample.framework, sample.platforms.join(" "), sample.url]
    .join(" ")
    .toLowerCase()
}

function normalizePath(path: string): string {
  if (!path.startsWith("/documentation/")) {
    return `/documentation/${normalizeDocumentationPath(path)}`
  }

  return `/documentation/${normalizeDocumentationPath(path.replace("/documentation/", ""))}`
}

export async function fetchSampleCatalog(forceRefresh = false): Promise<SampleCatalog> {
  const cached = catalogCache.entry
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  const response = await fetch(SAMPLE_CATALOG_URL, {
    headers: {
      "User-Agent": getRandomUserAgent(),
      Accept: "application/json",
      "Cache-Control": "no-cache",
    },
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch sample catalog: ${response.status} ${response.statusText}`)
  }

  const raw = (await response.json()) as {
    references?: Record<
      string,
      {
        title?: string
        url?: string
        role?: string
        abstract?: unknown
        type?: string
      }
    >
  }

  const samples: SampleCatalogReference[] = []

  for (const [identifier, reference] of Object.entries(raw.references ?? {})) {
    if (reference.role !== "sampleCode") continue
    if (!reference.url || !reference.url.startsWith("/documentation/")) continue

    const path = normalizePath(reference.url)
    const framework = parseFrameworkFromPath(path)

    samples.push({
      identifier,
      title: reference.title || identifier,
      url: path,
      abstract: parseAbstract(reference.abstract),
      framework,
      platforms: [],
      role: reference.role,
    })
  }

  const value: SampleCatalog = {
    updatedAt: new Date().toISOString(),
    samples,
  }

  catalogCache.entry = {
    value,
    expiresAt: Date.now() + CATALOG_TTL_MS,
  }

  return value
}

export async function searchAppleSampleCatalog(
  query: string,
  filters: SampleCodeSearchFilters = {},
): Promise<SampleCodeSearchResult[]> {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) {
    return []
  }

  const queryTokens = trimmed.split(/\s+/g).filter(Boolean)
  const catalog = await fetchSampleCatalog()
  const matches = catalog.samples
    .map((sample) => {
      const searchableText = buildSearchableText(sample)
      const score = scoreText(queryTokens, searchableText)
      return { sample, score }
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)

  const output: SampleCodeSearchResult[] = []

  for (const entry of matches) {
    const frameworkFilter = filters.framework?.toLowerCase()
    if (frameworkFilter && entry.sample.framework.toLowerCase() !== frameworkFilter) {
      continue
    }

    const details = await fetchAppleSampleCode(entry.sample.url)
    const metadata = details.metadata

    if (
      filters.platform &&
      !metadata.platforms.some(
        (platform) => platform.toLowerCase() === filters.platform?.toLowerCase(),
      )
    ) {
      continue
    }

    if (filters.language && metadata.language.toLowerCase() !== filters.language.toLowerCase()) {
      continue
    }

    if (!coerceBooleanFilter(filters.hasSource, metadata.hasSource)) {
      continue
    }

    output.push({
      score: entry.score,
      metadata,
    })

    if (output.length >= MAX_SOURCE_PROBE_RESULTS && !filters.hasSource) {
      // Cap source probing to keep responses fast when hasSource is not explicit.
      break
    }
  }

  return output
}

export function clearSampleCatalogCache() {
  catalogCache.entry = undefined
}
