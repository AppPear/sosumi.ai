import type { AppleDocJSON } from "../types"

export interface SampleCatalogReference {
  title: string
  url: string
  abstract: string
  identifier: string
  framework: string
  platforms: string[]
  role: string
}

export interface SampleCatalog {
  updatedAt: string
  samples: SampleCatalogReference[]
}

export interface SampleCodeMetadata {
  sampleId: string
  path: string
  title: string
  abstract: string
  framework: string
  frameworks: string[]
  platforms: string[]
  language: string
  hasSource: boolean
  sourceDownloadUrl?: string
  sourceChecksum?: string
  lastSeenHash: string
}

export interface SampleCodeDetails {
  metadata: SampleCodeMetadata
  markdown: string
  raw: AppleDocJSON
}

export interface SampleCodeSearchFilters {
  framework?: string
  platform?: string
  language?: string
  hasSource?: boolean
}

export interface SampleCodeSearchResult {
  score: number
  metadata: SampleCodeMetadata
}

export interface IndexedSourceFile {
  path: string
  language: string
  size: number
  content: string
}

export interface IndexedSampleSource {
  sampleId: string
  samplePath: string
  checksum?: string
  downloadUrl: string
  indexedAt: string
  files: IndexedSourceFile[]
}

export interface SourceFetchOptions {
  glob?: string
  maxFiles?: number
}

export interface SourceSnippet {
  path: string
  language: string
  snippet: string
}

export interface SourceFetchResult {
  metadata: SampleCodeMetadata
  indexedAt: string
  cacheHit: boolean
  files: SourceSnippet[]
}

export interface SourceSearchResult {
  sampleId: string
  samplePath: string
  sampleTitle: string
  sampleUrl: string
  framework: string
  platform: string[]
  filePath: string
  language: string
  score: number
  snippet: string
}
