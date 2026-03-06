import JSZip from "jszip"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  clearSampleCatalogCache,
  fetchSampleCatalog,
  searchAppleSampleCatalog,
} from "../src/lib/samplecode/catalog"
import { clearSamplePageCache, fetchAppleSampleCode } from "../src/lib/samplecode/fetch"
import {
  clearSampleSourceIndex,
  fetchAppleSampleSource,
  searchAppleSampleSource,
} from "../src/lib/samplecode/source"

const originalFetch = global.fetch

const sampleCatalogResponse = {
  references: {
    "doc://com.apple.documentation/documentation/AVFoundation/avcam-building-a-camera-app": {
      title: "AVCam: Building a camera app",
      role: "sampleCode",
      type: "topic",
      url: "/documentation/AVFoundation/avcam-building-a-camera-app",
      abstract: [{ type: "text", text: "Capture photos and record video." }],
    },
    "doc://com.apple.documentation/documentation/SwiftUI/creating-accessible-views": {
      title: "Creating accessible views",
      role: "sampleCode",
      type: "topic",
      url: "/documentation/SwiftUI/creating-accessible-views",
      abstract: [{ type: "text", text: "Accessibility modifiers in SwiftUI." }],
    },
    "doc://com.apple.documentation/documentation/Swift/String": {
      title: "String",
      role: "symbol",
      type: "topic",
      url: "/documentation/swift/string",
      abstract: [{ type: "text", text: "Not sample code." }],
    },
  },
}

function buildSamplePageJson(overrides: Record<string, unknown> = {}) {
  return {
    identifier: {
      url: "doc://com.apple.avfoundation/documentation/AVFoundation/avcam-building-a-camera-app",
      interfaceLanguage: "swift",
    },
    metadata: {
      title: "AVCam: Building a camera app",
      role: "sampleCode",
      roleHeading: "Sample Code",
      modules: [{ name: "AVFoundation" }],
      platforms: [{ name: "iOS", introducedAt: "17.0", beta: false }],
    },
    abstract: [{ type: "text", text: "Capture photos and record video with AVFoundation." }],
    sampleCodeDownload: {
      action: {
        identifier: "download-avcam",
      },
    },
    primaryContentSections: [
      {
        kind: "content",
        content: [
          {
            type: "heading",
            level: 2,
            text: "Overview",
          },
          {
            type: "paragraph",
            inlineContent: [{ type: "text", text: "Camera pipeline setup." }],
          },
        ],
      },
    ],
    references: {
      "download-avcam": {
        type: "download",
        url: "https://example.invalid/AVCam.zip",
        checksum: "sha256-avcam",
      },
    },
    ...overrides,
  }
}

describe("sample code pipeline", () => {
  afterEach(() => {
    clearSampleCatalogCache()
    clearSamplePageCache()
    clearSampleSourceIndex()
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it("catalog ingestion keeps sampleCode references only", async () => {
    global.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(sampleCatalogResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    )

    const catalog = await fetchSampleCatalog(true)

    expect(catalog.samples).toHaveLength(2)
    expect(catalog.samples.every((sample) => sample.role === "sampleCode")).toBe(true)
    expect(catalog.samples[0].url).toBe("/documentation/AVFoundation/avcam-building-a-camera-app")
  })

  it("sample detail extraction captures source metadata", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(buildSamplePageJson()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    )

    const details = await fetchAppleSampleCode(
      "/documentation/AVFoundation/avcam-building-a-camera-app",
    )

    expect(details.metadata.title).toBe("AVCam: Building a camera app")
    expect(details.metadata.hasSource).toBe(true)
    expect(details.metadata.sourceDownloadUrl).toBe("https://example.invalid/AVCam.zip")
    expect(details.metadata.sourceChecksum).toBe("sha256-avcam")
    expect(details.metadata.lastSeenHash).toBe("sha256-avcam")
    expect(details.markdown).toContain("# AVCam: Building a camera app")
  })

  it("on-demand source indexing caches extracted files", async () => {
    const zip = new JSZip()
    zip.file("AVCam/CaptureService.swift", "actor CaptureService {\n  func setUpSession() {}\n}\n")
    zip.file("AVCam/Readme.md", "AVCam sample")
    const zipBuffer = await zip.generateAsync({ type: "arraybuffer" })

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildSamplePageJson()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(zipBuffer, {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Length": String(zipBuffer.byteLength),
          },
        }),
      )

    const first = await fetchAppleSampleSource(
      "/documentation/avfoundation/avcam-building-a-camera-app",
    )
    const second = await fetchAppleSampleSource(
      "/documentation/avfoundation/avcam-building-a-camera-app",
    )

    expect(first.cacheHit).toBe(false)
    expect(second.cacheHit).toBe(true)
    expect(first.files.some((file) => file.path.endsWith("CaptureService.swift"))).toBe(true)
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it("source search returns ranked code snippets", async () => {
    const zip = new JSZip()
    zip.file(
      "AVCam/CaptureService.swift",
      "actor CaptureService {\n  func setUpSession() async {\n    let session = AVCaptureSession()\n  }\n}\n",
    )
    zip.file("AVCam/CameraView.swift", "struct CameraView {}")
    const zipBuffer = await zip.generateAsync({ type: "arraybuffer" })

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildSamplePageJson()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(zipBuffer, {
          status: 200,
          headers: { "Content-Type": "application/zip" },
        }),
      )

    await fetchAppleSampleSource("/documentation/avfoundation/avcam-building-a-camera-app")

    const hits = await searchAppleSampleSource("AVCaptureSession actor concurrency")

    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].filePath).toContain("CaptureService.swift")
    expect(hits[0].snippet).toContain("AVCaptureSession")
  })

  it("refreshes source index when checksum changes", async () => {
    const zipV1 = new JSZip()
    zipV1.file("AVCam/CaptureService.swift", "actor CaptureService { func oldImpl() {} }")
    const zipV1Buffer = await zipV1.generateAsync({ type: "arraybuffer" })

    const zipV2 = new JSZip()
    zipV2.file("AVCam/CaptureService.swift", "actor CaptureService { func newImpl() {} }")
    const zipV2Buffer = await zipV2.generateAsync({ type: "arraybuffer" })

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(buildSamplePageJson()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(new Response(zipV1Buffer, { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(
            buildSamplePageJson({
              references: {
                "download-avcam": {
                  type: "download",
                  url: "https://example.invalid/AVCam-v2.zip",
                  checksum: "sha256-avcam-v2",
                },
              },
            }),
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response(zipV2Buffer, { status: 200 }))

    const first = await fetchAppleSampleSource(
      "/documentation/avfoundation/avcam-building-a-camera-app",
    )
    clearSamplePageCache()
    const second = await fetchAppleSampleSource(
      "/documentation/avfoundation/avcam-building-a-camera-app",
    )

    expect(first.cacheHit).toBe(false)
    expect(second.cacheHit).toBe(false)
    expect(second.files[0].snippet).toContain("newImpl")
  })

  it("supports metadata search filters", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleCatalogResponse), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(
            buildSamplePageJson({
              identifier: {
                url: "doc://com.apple.documentation/documentation/SwiftUI/creating-accessible-views",
                interfaceLanguage: "swift",
              },
              metadata: {
                title: "Creating accessible views",
                role: "sampleCode",
                roleHeading: "Sample Code",
                modules: [{ name: "SwiftUI" }],
                platforms: [{ name: "macOS", introducedAt: "14.0", beta: false }],
              },
              sampleCodeDownload: undefined,
              references: {},
            }),
          ),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )

    const results = await searchAppleSampleCatalog("accessible", {
      framework: "swiftui",
      hasSource: false,
    })

    expect(results).toHaveLength(1)
    expect(results[0].metadata.framework.toLowerCase()).toBe("swiftui")
    expect(results[0].metadata.hasSource).toBe(false)
  })
})
