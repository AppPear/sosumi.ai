import { beforeEach, describe, expect, it, vi } from "vitest"

const toolHandlers = new Map<string, (input: unknown) => Promise<unknown>>()
const fetchVideoTranscriptMarkdown = vi.fn()
const searchAppleSampleCode = vi.fn()
const fetchAppleSampleCodeByPath = vi.fn()
const fetchAppleSampleCodeSource = vi.fn()
const searchSampleCodeSource = vi.fn()

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => {
  class McpServerMock {
    registerTool(
      name: string,
      _config: unknown,
      handler: (input: unknown) => Promise<unknown>,
    ): void {
      toolHandlers.set(name, handler)
    }
  }

  return {
    McpServer: McpServerMock,
  }
})

vi.mock("../src/lib/video", () => ({
  fetchVideoTranscriptMarkdown,
}))

vi.mock("../src/lib/samplecode", () => ({
  searchAppleSampleCode,
  fetchAppleSampleCodeByPath,
  fetchAppleSampleCodeSource,
  searchSampleCodeSource,
}))

describe("MCP tools registration", () => {
  beforeEach(() => {
    toolHandlers.clear()
    fetchVideoTranscriptMarkdown.mockReset()
    searchAppleSampleCode.mockReset()
    fetchAppleSampleCodeByPath.mockReset()
    fetchAppleSampleCodeSource.mockReset()
    searchSampleCodeSource.mockReset()
  })

  it("registers and runs fetchAppleVideoTranscript with path input", async () => {
    fetchVideoTranscriptMarkdown.mockResolvedValue(`# Transcript\n\n${"A".repeat(150)}`)

    const { createMcpServer } = await import("../src/lib/mcp")
    createMcpServer()

    const handler = toolHandlers.get("fetchAppleVideoTranscript")
    expect(handler).toBeDefined()

    const result = (await handler?.({
      path: "/videos/play/wwdc2021/10133",
    })) as { content: Array<{ text: string }> }

    expect(fetchVideoTranscriptMarkdown).toHaveBeenCalledWith(
      "https://developer.apple.com/videos/play/wwdc2021/10133/",
      "wwdc2021",
      "10133",
    )
    expect(result.content[0].text).toContain("# Transcript")
  })

  it("supports non-WWDC /videos/play collections", async () => {
    fetchVideoTranscriptMarkdown.mockResolvedValue(`# Transcript\n\n${"A".repeat(150)}`)

    const { createMcpServer } = await import("../src/lib/mcp")
    createMcpServer()

    const handler = toolHandlers.get("fetchAppleVideoTranscript")
    const result = (await handler?.({
      path: "/videos/play/meet-with-apple/208",
    })) as { content: Array<{ text: string }> }

    expect(fetchVideoTranscriptMarkdown).toHaveBeenCalledWith(
      "https://developer.apple.com/videos/play/meet-with-apple/208/",
      "meet-with-apple",
      "208",
    )
    expect(result.content[0].text).toContain("# Transcript")
  })

  it("returns a readable error for invalid video path input", async () => {
    const { createMcpServer } = await import("../src/lib/mcp")
    createMcpServer()

    const handler = toolHandlers.get("fetchAppleVideoTranscript")
    const result = (await handler?.({
      path: "/videos/wwdc2021/",
    })) as { content: Array<{ text: string }> }

    expect(fetchVideoTranscriptMarkdown).not.toHaveBeenCalled()
    expect(result.content[0].text).toContain(
      'Error fetching Apple video transcript for "/videos/wwdc2021/"',
    )
    expect(result.content[0].text).toContain("Invalid Apple video path")
  })

  it("registers and runs searchAppleSampleCode", async () => {
    searchAppleSampleCode.mockResolvedValue([
      {
        score: 9,
        metadata: {
          title: "AVCam: Building a camera app",
          path: "/documentation/avfoundation/avcam-building-a-camera-app",
          abstract: "Capture photos and record video.",
          framework: "avfoundation",
          frameworks: ["AVFoundation"],
          platforms: ["iOS"],
          language: "swift",
          hasSource: true,
          sourceDownloadUrl: "https://example.invalid/AVCam.zip",
          sourceChecksum: "sha256-avcam",
          sampleId:
            "doc://com.apple.avfoundation/documentation/AVFoundation/avcam-building-a-camera-app",
          lastSeenHash: "sha256-avcam",
        },
      },
    ])

    const { createMcpServer } = await import("../src/lib/mcp")
    createMcpServer()

    const handler = toolHandlers.get("searchAppleSampleCode")
    const result = (await handler?.({
      query: "camera",
    })) as { structuredContent: { results: Array<{ title: string }> } }

    expect(searchAppleSampleCode).toHaveBeenCalledWith("camera", {
      framework: undefined,
      platform: undefined,
      language: undefined,
      hasSource: undefined,
    })
    expect(result.structuredContent.results[0].title).toBe("AVCam: Building a camera app")
  })

  it("registers and runs fetchAppleSampleSource", async () => {
    fetchAppleSampleCodeSource.mockResolvedValue({
      indexedAt: "2026-03-06T00:00:00.000Z",
      cacheHit: false,
      metadata: {
        title: "AVCam",
      },
      files: [
        { path: "AVCam/CaptureService.swift", language: "swift", snippet: "actor CaptureService" },
      ],
    })

    const { createMcpServer } = await import("../src/lib/mcp")
    createMcpServer()

    const handler = toolHandlers.get("fetchAppleSampleSource")
    const result = (await handler?.({
      sample: "/documentation/avfoundation/avcam-building-a-camera-app",
      glob: "**/*.swift",
      maxFiles: 10,
    })) as { structuredContent: { cacheHit: boolean; files: Array<{ path: string }> } }

    expect(fetchAppleSampleCodeSource).toHaveBeenCalledWith(
      "/documentation/avfoundation/avcam-building-a-camera-app",
      {
        glob: "**/*.swift",
        maxFiles: 10,
      },
    )
    expect(result.structuredContent.cacheHit).toBe(false)
    expect(result.structuredContent.files[0].path).toBe("AVCam/CaptureService.swift")
  })
})
