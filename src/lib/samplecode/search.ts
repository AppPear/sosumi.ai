import { searchAppleSampleCatalog } from "./catalog"
import { fetchAppleSampleCode } from "./fetch"
import { fetchAppleSampleSource, searchAppleSampleSource } from "./source"
import type {
  SampleCodeSearchFilters,
  SampleCodeSearchResult,
  SourceFetchOptions,
  SourceFetchResult,
  SourceSearchResult,
} from "./types"

export async function searchAppleSampleCode(
  query: string,
  filters: SampleCodeSearchFilters = {},
): Promise<SampleCodeSearchResult[]> {
  return searchAppleSampleCatalog(query, filters)
}

export async function fetchAppleSampleCodeByPath(path: string) {
  return fetchAppleSampleCode(path)
}

export async function fetchAppleSampleCodeSource(
  pathOrId: string,
  options: SourceFetchOptions = {},
): Promise<SourceFetchResult> {
  return fetchAppleSampleSource(pathOrId, options)
}

export async function searchSampleCodeSource(
  query: string,
  filters: {
    framework?: string
    platform?: string
    maxResults?: number
  } = {},
): Promise<SourceSearchResult[]> {
  return searchAppleSampleSource(query, filters)
}

export async function ensureSampleSourceIndexed(
  pathOrId: string,
  options: SourceFetchOptions = {},
) {
  await fetchAppleSampleCodeSource(pathOrId, options)
}
