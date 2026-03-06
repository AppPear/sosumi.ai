import { parseCliArgs, resolveFetchEndpoint } from "./lib/cli-endpoints"
import { fetchExternalDocumentationMarkdown } from "./lib/external"
import { NotFoundError } from "./lib/fetch"
import {
  extractHIGPaths,
  fetchHIGPageData,
  fetchHIGTableOfContents,
  renderHIGFromJSON,
  renderHIGTableOfContents,
} from "./lib/hig"
import { fetchJSONData, renderFromJSON } from "./lib/reference"
import {
  fetchAppleSampleCodeByPath,
  fetchAppleSampleCodeSource,
  searchAppleSampleCode,
  searchSampleCodeSource,
} from "./lib/samplecode"
import { searchAppleDeveloperDocs } from "./lib/search"
import { generateAppleDocUrl, normalizeDocumentationPath } from "./lib/url"
import { fetchVideoTranscriptMarkdown } from "./lib/video"

function printUsage() {
  console.error(`Usage:
  sosumi fetch <url-or-path> [--json]
  sosumi search <query> [--json]
  sosumi sample search <query> [--json]
  sosumi sample fetch <path> [--json]
  sosumi sample source <path-or-id> [--glob <pattern>] [--max-files <n>] [--json]
  sosumi sample source-search <query> [--json]
  sosumi serve [wrangler-dev-args...]

Examples:
  npx @nshipster/sosumi fetch https://developer.apple.com/documentation/swift/array
  npx @nshipster/sosumi fetch /videos/play/wwdc2021/10133
  npx @nshipster/sosumi search "SwiftData"
  npx @nshipster/sosumi sample search "camera app"
  npx @nshipster/sosumi sample source /documentation/avfoundation/avcam-building-a-camera-app --glob "**/*.swift" --max-files 40
  npx @nshipster/sosumi serve --port 8787
`)
}

function printTextOutput(text: string) {
  process.stdout.write(text)
}

function printJsonOutput(value: unknown) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

async function runFetch(input: string, json: boolean) {
  const endpoint = resolveFetchEndpoint(input)

  if (endpoint.startsWith("/documentation/")) {
    const documentationPath = endpoint.replace(/^\/documentation\//, "")
    const normalizedPath = normalizeDocumentationPath(documentationPath)
    const appleUrl = generateAppleDocUrl(normalizedPath)
    const jsonData = await fetchJSONData(normalizedPath)
    const markdown = await renderFromJSON(jsonData, appleUrl)
    if (json) {
      printJsonOutput({ url: appleUrl, content: markdown })
    } else {
      printTextOutput(markdown)
    }
    return
  }

  if (endpoint === "/design/human-interface-guidelines") {
    const markdown = await renderHIGTableOfContents(await fetchHIGTableOfContents())
    const sourceUrl = "https://developer.apple.com/design/human-interface-guidelines/"
    if (json) {
      printJsonOutput({ url: sourceUrl, content: markdown })
    } else {
      printTextOutput(markdown)
    }
    return
  }

  if (endpoint.startsWith("/design/human-interface-guidelines/")) {
    const higPath = endpoint.replace(/^\/design\/human-interface-guidelines\//, "")
    const { sourceUrl, markdown } = await fetchHigMarkdown(higPath)
    if (json) {
      printJsonOutput({ url: sourceUrl, content: markdown })
    } else {
      printTextOutput(markdown)
    }
    return
  }

  if (endpoint.startsWith("/videos/play/")) {
    const segments = endpoint.split("/")
    const collection = segments[3] as string
    const videoId = segments[4] as string
    const sourceUrl = `https://developer.apple.com/videos/play/${collection}/${videoId}/`
    const markdown = await fetchVideoTranscriptMarkdown(sourceUrl, collection, videoId)
    if (json) {
      printJsonOutput({ url: sourceUrl, content: markdown })
    } else {
      printTextOutput(markdown)
    }
    return
  }

  if (endpoint.startsWith("/external/")) {
    const externalUrl = endpoint.replace(/^\/external\//, "")
    const markdown = await fetchExternalDocumentationMarkdown(externalUrl, {
      EXTERNAL_DOC_HOST_ALLOWLIST: process.env.EXTERNAL_DOC_HOST_ALLOWLIST,
      EXTERNAL_DOC_HOST_BLOCKLIST: process.env.EXTERNAL_DOC_HOST_BLOCKLIST,
    })
    if (json) {
      printJsonOutput({ url: externalUrl, content: markdown })
    } else {
      printTextOutput(markdown)
    }
    return
  }

  throw new Error(`Unsupported fetch endpoint: ${endpoint}`)
}

async function fetchHigMarkdown(higPath: string): Promise<{ sourceUrl: string; markdown: string }> {
  const sourceUrlFor = (path: string) =>
    `https://developer.apple.com/design/human-interface-guidelines/${path}`

  const resolvedPath = await resolveHigPathForFetch(higPath)

  try {
    const sourceUrl = sourceUrlFor(resolvedPath)
    const markdown = await renderHIGFromJSON(await fetchHIGPageData(resolvedPath), sourceUrl)
    return { sourceUrl, markdown }
  } catch (error) {
    if (error instanceof NotFoundError && resolvedPath !== higPath) {
      const sourceUrl = sourceUrlFor(higPath)
      const markdown = await renderHIGFromJSON(await fetchHIGPageData(higPath), sourceUrl)
      return { sourceUrl, markdown }
    }
    throw error
  }
}

async function resolveHigPathForFetch(higPath: string): Promise<string> {
  if (!higPath.includes("/")) {
    return higPath
  }

  // HIG moved many topics from grouped paths (e.g. foundations/color -> color).
  // Resolve legacy grouped paths by leaf slug from the live ToC when unique.
  const leaf = higPath.split("/").filter(Boolean).pop()
  if (!leaf) {
    return higPath
  }

  const paths = extractHIGPaths(await fetchHIGTableOfContents())
  const matches = paths.filter((path) => path === leaf || path.endsWith(`/${leaf}`))
  return matches.length === 1 ? matches[0] : higPath
}

async function runSearch(query: string, json: boolean) {
  const trimmedQuery = query.trim()
  if (!trimmedQuery) {
    console.error("Search query cannot be empty")
    process.exitCode = 1
    return
  }

  const searchResponse = await searchAppleDeveloperDocs(trimmedQuery)
  if (json) {
    printJsonOutput(searchResponse)
    return
  }

  if (searchResponse.results.length === 0) {
    console.error(`No results found for "${trimmedQuery}"`)
    process.exitCode = 2
    return
  }

  const resultText =
    `Found ${searchResponse.results.length} result(s) for "${trimmedQuery}":\n\n` +
    searchResponse.results
      .map(
        (result, index) =>
          `${index + 1}. ${result.title}\n   ${result.url}\n   ${result.description || "No description"}`,
      )
      .join("\n\n")
  printTextOutput(resultText)
}

async function runSampleSearch(query: string, json: boolean) {
  const trimmedQuery = query.trim()
  if (!trimmedQuery) {
    console.error("Sample search query cannot be empty")
    process.exitCode = 1
    return
  }

  const results = await searchAppleSampleCode(trimmedQuery)
  if (json) {
    printJsonOutput({ query: trimmedQuery, results })
    return
  }

  if (results.length === 0) {
    console.error(`No sample results found for "${trimmedQuery}"`)
    process.exitCode = 2
    return
  }

  const output =
    `Found ${results.length} sample result(s) for "${trimmedQuery}":\n\n` +
    results
      .map(
        (result, index) =>
          `${index + 1}. ${result.metadata.title}\n   https://developer.apple.com${result.metadata.path}\n   ${result.metadata.abstract || "No abstract"}\n   hasSource=${result.metadata.hasSource}`,
      )
      .join("\n\n")

  printTextOutput(output)
}

async function runSampleFetch(path: string, json: boolean) {
  const details = await fetchAppleSampleCodeByPath(path)
  if (json) {
    printJsonOutput({
      metadata: details.metadata,
      content: details.markdown,
    })
    return
  }
  printTextOutput(details.markdown)
}

async function runSampleSource(
  samplePathOrId: string,
  json: boolean,
  options: { glob?: string; maxFiles?: number },
) {
  const result = await fetchAppleSampleCodeSource(samplePathOrId, options)
  if (json) {
    printJsonOutput(result)
    return
  }

  const header =
    `${result.cacheHit ? "Using cached" : "Indexed new"} source for ${result.metadata.title}\n` +
    `Indexed at: ${result.indexedAt}\n` +
    `Returned files: ${result.files.length}\n\n`

  const body = result.files
    .map((file, index) => `${index + 1}. ${file.path} (${file.language})\n${file.snippet}\n`)
    .join("\n")

  printTextOutput(`${header}${body}`)
}

async function runSampleSourceSearch(query: string, json: boolean) {
  const trimmedQuery = query.trim()
  if (!trimmedQuery) {
    console.error("Sample source search query cannot be empty")
    process.exitCode = 1
    return
  }

  const results = await searchSampleCodeSource(trimmedQuery)
  if (json) {
    printJsonOutput({ query: trimmedQuery, results })
    return
  }

  if (results.length === 0) {
    console.error(`No indexed sample source results found for "${trimmedQuery}"`)
    process.exitCode = 2
    return
  }

  const output =
    `Found ${results.length} indexed sample source result(s) for "${trimmedQuery}":\n\n` +
    results
      .map(
        (result, index) =>
          `${index + 1}. ${result.sampleTitle} :: ${result.filePath}\n   ${result.sampleUrl}\n   score=${result.score}\n${result.snippet}`,
      )
      .join("\n\n")

  printTextOutput(output)
}

export async function main(argv: string[] = process.argv.slice(2)) {
  const { help, flags, positionals } = parseCliArgs(argv)
  if (help) {
    printUsage()
    return
  }

  if (positionals.length < 2) {
    printUsage()
    process.exitCode = 1
    return
  }

  const [command, ...rest] = positionals
  const payload = rest.join(" ")

  if (command === "fetch") {
    await runFetch(payload, flags.json)
    return
  }

  if (command === "search") {
    await runSearch(payload, flags.json)
    return
  }

  if (command === "sample") {
    if (rest.length < 2) {
      printUsage()
      process.exitCode = 1
      return
    }

    const [sampleCommand, ...sampleRest] = rest
    const samplePayload = sampleRest.join(" ")

    if (sampleCommand === "search") {
      await runSampleSearch(samplePayload, flags.json)
      return
    }

    if (sampleCommand === "fetch") {
      await runSampleFetch(samplePayload, flags.json)
      return
    }

    if (sampleCommand === "source") {
      await runSampleSource(samplePayload, flags.json, {
        glob: flags.glob,
        maxFiles: flags.maxFiles,
      })
      return
    }

    if (sampleCommand === "source-search") {
      await runSampleSourceSearch(samplePayload, flags.json)
      return
    }

    throw new Error(`Unknown sample command: ${sampleCommand}`)
  }

  // "serve" is still handled by bin wrapper to keep wrangler process behavior.
  if (command === "serve") {
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`sosumi: ${message}`)
  process.exit(1)
})
