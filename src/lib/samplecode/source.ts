import JSZip from "jszip"
import { fetchAppleSampleCode, fetchJsonWithRetry } from "./fetch"
import type {
  IndexedSampleSource,
  IndexedSourceFile,
  SampleCodeMetadata,
  SourceFetchOptions,
  SourceFetchResult,
  SourceSearchResult,
  SourceSnippet,
} from "./types"

const MAX_ZIP_BYTES = 80 * 1024 * 1024
const MAX_FILES_DEFAULT = 120
const MAX_FILE_BYTES = 300 * 1024
const MAX_SNIPPET_CHARS = 600

const ALLOWED_EXTENSIONS = new Set([
  ".swift",
  ".m",
  ".mm",
  ".h",
  ".hpp",
  ".c",
  ".cpp",
  ".metal",
  ".plist",
  ".storyboard",
  ".xib",
  ".entitlements",
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".txt",
  ".strings",
])

interface SourceIndexEntry {
  value: IndexedSampleSource
  updatedAtMs: number
}

const sourceIndex = new Map<string, SourceIndexEntry>()

function extensionFor(path: string): string {
  const index = path.lastIndexOf(".")
  if (index === -1) return ""
  return path.slice(index).toLowerCase()
}

function languageForPath(path: string): string {
  const ext = extensionFor(path)
  switch (ext) {
    case ".swift":
      return "swift"
    case ".m":
    case ".mm":
    case ".h":
    case ".hpp":
    case ".c":
    case ".cpp":
      return "objective-c"
    case ".metal":
      return "metal"
    case ".plist":
    case ".storyboard":
    case ".xib":
    case ".entitlements":
      return "xml"
    case ".json":
      return "json"
    case ".yaml":
    case ".yml":
      return "yaml"
    case ".md":
      return "markdown"
    default:
      return "text"
  }
}

function isBinaryContent(content: Uint8Array): boolean {
  for (let i = 0; i < content.length && i < 1024; i += 1) {
    if (content[i] === 0) {
      return true
    }
  }
  return false
}

function normalizeSamplePathOrId(pathOrId: string): string {
  const trimmed = pathOrId.trim()
  if (!trimmed) {
    throw new Error("Sample identifier cannot be empty")
  }

  if (trimmed.startsWith("doc://")) {
    const match = trimmed.match(/\/documentation\/(.+)$/i)
    if (!match) {
      throw new Error("Invalid doc:// sample identifier")
    }
    return `/documentation/${match[1].toLowerCase()}`
  }

  if (trimmed.startsWith("/documentation/")) {
    return `/documentation/${trimmed.replace("/documentation/", "").toLowerCase()}`
  }

  return `/documentation/${trimmed.toLowerCase()}`
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "::DOUBLE_STAR::")
    .replace(/\*/g, "[^/]*")
    .replace(/::DOUBLE_STAR::/g, ".*")
  return new RegExp(`^${escaped}$`, "i")
}

function buildSnippet(content: string, query?: string): string {
  const normalized = content.replace(/\r/g, "")
  if (!query?.trim()) {
    return normalized.slice(0, MAX_SNIPPET_CHARS)
  }

  const lowerContent = normalized.toLowerCase()
  const token = query.toLowerCase().trim()
  const index = lowerContent.indexOf(token)
  if (index === -1) {
    return normalized.slice(0, MAX_SNIPPET_CHARS)
  }

  const start = Math.max(0, index - 200)
  const end = Math.min(normalized.length, index + token.length + 250)
  return normalized.slice(start, end)
}

function scoreSourceHit(queryTokens: string[], filePath: string, content: string): number {
  const lowerPath = filePath.toLowerCase()
  const lowerContent = content.toLowerCase()
  let score = 0

  for (const token of queryTokens) {
    if (!token) continue

    if (lowerPath.includes(token)) {
      score += 6
    }

    const matchCount = lowerContent.split(token).length - 1
    if (matchCount > 0) {
      score += Math.min(8, matchCount)
    }

    if (lowerContent.includes(`class ${token}`) || lowerContent.includes(`struct ${token}`)) {
      score += 4
    }
  }

  return score
}

async function resolveDownloadUrl(metadata: SampleCodeMetadata): Promise<string> {
  if (metadata.sourceDownloadUrl) {
    return metadata.sourceDownloadUrl
  }

  const docPath = metadata.path.replace(/^\/documentation\//, "")
  const jsonUrl = `https://developer.apple.com/tutorials/data/documentation/${docPath}.json`
  const jsonData = await fetchJsonWithRetry(jsonUrl)
  const sampleDownload = (jsonData as { sampleCodeDownload?: { action?: { identifier?: string } } })
    .sampleCodeDownload
  const actionIdentifier = sampleDownload?.action?.identifier
  const reference = actionIdentifier ? jsonData.references?.[actionIdentifier] : undefined
  const downloadUrl = (reference as { url?: string } | undefined)?.url
  if (!downloadUrl) {
    throw new Error(`Sample source download is unavailable for ${metadata.path}`)
  }
  return downloadUrl
}

async function buildIndexFromArchive(
  metadata: SampleCodeMetadata,
  archiveBuffer: ArrayBuffer,
  options: SourceFetchOptions,
): Promise<IndexedSampleSource> {
  const maxFiles = Math.max(1, Math.min(options.maxFiles ?? MAX_FILES_DEFAULT, MAX_FILES_DEFAULT))
  const matcher = options.glob ? globToRegExp(options.glob) : null

  const zip = await JSZip.loadAsync(archiveBuffer)
  const files: IndexedSourceFile[] = []

  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue
    if (files.length >= maxFiles) break

    const normalizedName = name.replace(/^\/+/, "")
    if (matcher && !matcher.test(normalizedName)) {
      continue
    }

    const ext = extensionFor(normalizedName)
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      continue
    }

    const bytes = await entry.async("uint8array")
    if (bytes.length > MAX_FILE_BYTES) {
      continue
    }

    if (isBinaryContent(bytes)) {
      continue
    }

    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim()
    if (!text) {
      continue
    }

    files.push({
      path: normalizedName,
      language: languageForPath(normalizedName),
      size: bytes.length,
      content: text,
    })
  }

  return {
    sampleId: metadata.sampleId,
    samplePath: metadata.path,
    checksum: metadata.sourceChecksum,
    downloadUrl: await resolveDownloadUrl(metadata),
    indexedAt: new Date().toISOString(),
    files,
  }
}

export async function fetchAppleSampleSource(
  samplePathOrId: string,
  options: SourceFetchOptions = {},
): Promise<SourceFetchResult> {
  const path = normalizeSamplePathOrId(samplePathOrId)
  const details = await fetchAppleSampleCode(path)
  const metadata = details.metadata

  if (!metadata.hasSource && !metadata.sourceDownloadUrl) {
    throw new Error(`Sample source download is unavailable for ${path}`)
  }

  const existing = sourceIndex.get(path)
  const sameChecksum =
    !!metadata.sourceChecksum && existing?.value.checksum === metadata.sourceChecksum
  if (existing && (sameChecksum || (!metadata.sourceChecksum && existing.value.files.length > 0))) {
    return {
      metadata,
      indexedAt: existing.value.indexedAt,
      cacheHit: true,
      files: existing.value.files.map<SourceSnippet>((file) => ({
        path: file.path,
        language: file.language,
        snippet: buildSnippet(file.content),
      })),
    }
  }

  const downloadUrl = await resolveDownloadUrl(metadata)
  const response = await fetch(downloadUrl, {
    headers: {
      Accept: "application/zip, application/octet-stream",
    },
  })

  if (!response.ok) {
    throw new Error(`Failed to download sample source: ${response.status} ${response.statusText}`)
  }

  const contentLength = Number(response.headers.get("content-length") || "0")
  if (contentLength > MAX_ZIP_BYTES) {
    throw new Error(`Sample source archive exceeds maximum size (${MAX_ZIP_BYTES} bytes)`)
  }

  const archiveBuffer = await response.arrayBuffer()
  if (archiveBuffer.byteLength > MAX_ZIP_BYTES) {
    throw new Error(`Sample source archive exceeds maximum size (${MAX_ZIP_BYTES} bytes)`)
  }

  const index = await buildIndexFromArchive(metadata, archiveBuffer, options)

  sourceIndex.set(path, {
    value: index,
    updatedAtMs: Date.now(),
  })

  return {
    metadata,
    indexedAt: index.indexedAt,
    cacheHit: false,
    files: index.files.map((file) => ({
      path: file.path,
      language: file.language,
      snippet: buildSnippet(file.content),
    })),
  }
}

export async function searchAppleSampleSource(
  query: string,
  filters: {
    framework?: string
    platform?: string
    maxResults?: number
  } = {},
): Promise<SourceSearchResult[]> {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) {
    return []
  }

  const maxResults = Math.max(1, Math.min(filters.maxResults ?? 25, 100))
  const queryTokens = trimmed.split(/\s+/).filter(Boolean)
  const results: SourceSearchResult[] = []

  for (const { value } of sourceIndex.values()) {
    const details = await fetchAppleSampleCode(value.samplePath)
    const metadata = details.metadata

    if (filters.framework && metadata.framework.toLowerCase() !== filters.framework.toLowerCase()) {
      continue
    }

    if (
      filters.platform &&
      !metadata.platforms.some(
        (platform) => platform.toLowerCase() === filters.platform?.toLowerCase(),
      )
    ) {
      continue
    }

    for (const file of value.files) {
      const score = scoreSourceHit(queryTokens, file.path, file.content)
      if (score === 0) continue

      results.push({
        sampleId: metadata.sampleId,
        samplePath: metadata.path,
        sampleTitle: metadata.title,
        sampleUrl: `https://developer.apple.com${metadata.path}`,
        framework: metadata.framework,
        platform: metadata.platforms,
        filePath: file.path,
        language: file.language,
        score,
        snippet: buildSnippet(file.content, trimmed),
      })
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, maxResults)
}

export function clearSampleSourceIndex() {
  sourceIndex.clear()
}

export function getSampleSourceIndexStats() {
  let fileCount = 0
  for (const entry of sourceIndex.values()) {
    fileCount += entry.value.files.length
  }

  return {
    sampleCount: sourceIndex.size,
    fileCount,
  }
}
