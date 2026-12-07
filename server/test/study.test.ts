import { describe, expect, it, vi } from "vitest"
import bundled from "../../src/data/tutorials.json"
import { bundledStudy, cachedStudy, requestStudy, saveCachedStudy } from "../../src/study-client"
import { consumeSse, encodeSseEvent } from "../../src/sse"
import { formatStudyTime, studyCacheKey, validateLegacyQuiz, validateLegacySummary, validateQuiz, validateSummary } from "../../src/study-schema"
import { geminiBody, geminiText } from "../worker/gemini"
import { allowedOrigin, clientAddress, RATE_LIMIT, type StudyKv } from "../worker/http"
import { handleRequest, type Env } from "../worker/index"
import { videoSegments } from "../worker/pipeline"
import { chooseTrack, cuesToPrompt, mergeCues, parseJson3, parseTimedTextXml } from "../worker/transcript"
import { dryRunReport, dHashFromGray, estimateTokens, keepChanged, mergeSnippets, parsePtsTimes } from "../../scripts/frames"

const videoId = "GD07TrnIS0c"
const entry = (bundled as Record<string, unknown>)[videoId]
const legacySummary = validateLegacySummary(entry, videoId)
const legacyQuiz = validateLegacyQuiz(entry, videoId)
const explained = "এই অংশে ক্লাসে যা শেখানো হয়েছে তা ব্যাখ্যা করা হয়েছে, কেন সেটা দরকার এবং কোডটা কী করে।"
const summary = {
  v: 2 as const,
  videoId,
  title: "Class 04",
  overview: "ফাংশন শেখানো হয়েছে যাতে একই কাজ বারবার না লিখে একটা ফরম্যাট বানিয়ে কল করা যায়।",
  sections: [
    { title: "ফাংশন কেন লাগে", body: explained, code: "def greet():\n    print(\"ভাই স্টোর\")", t: 40 },
    { title: "parameter", body: explained, t: 674 },
    { title: "return", body: explained, code: "def discount_amount(value):\n    return value * 0.05", output: "5", t: 1783 },
  ],
  code: [{ title: "greet", code: "def greet():\n    print(\"ভাই স্টোর\")\n\ngreet()", t: 365 }],
  takeaways: ["একই কাজ রিপিট করব না।", "return ভ্যালু ফেরত পাঠায়।", "parameter আর argument আলাদা।", "কোড ইংরেজিতেই থাকে।"],
  codeSource: "transcript" as const,
}
const quiz = { v: 2 as const, videoId, title: "Class 04 quiz", codeSource: "transcript" as const, quiz: legacyQuiz?.quiz ?? [] }

function memoryKv(): StudyKv & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    async get(key) { return store.has(key) ? store.get(key) ?? null : null },
    async put(key, value) { store.set(key, value) },
  }
}

function env(kv: StudyKv, key = "test-key"): Env {
  return { STUDY_CACHE: kv, GEMINI_API_KEY: key, GEMINI_MODEL: "gemini-3.5-flash" }
}

function geminiResult(document: unknown, status = 200) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify(document) }] } }],
  }), { status, headers: { "Content-Type": "application/json" } })
}

function playerResponse() {
  return new Response(JSON.stringify({
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          { baseUrl: "https://www.youtube.com/api/timedtext?v=GD07TrnIS0c&lang=en", languageCode: "en" },
          { baseUrl: "https://www.youtube.com/api/timedtext?v=GD07TrnIS0c&lang=bn&kind=asr", languageCode: "bn", kind: "asr" },
        ],
      },
    },
  }))
}

describe("bundled Class 04", () => {
  it("keeps the short offline note and accepts a rich note", () => {
    expect(legacySummary?.points).toHaveLength(8)
    expect(legacyQuiz?.quiz).toHaveLength(8)
    expect(validateSummary(entry, videoId)).toBeNull()
    expect(bundledStudy(videoId).summary).toBeUndefined()
    expect(bundledStudy(videoId).legacySummary?.overview).toContain("ফাংশন")
    expect(bundledStudy(videoId).legacyQuiz?.quiz[0]?.q).toBeTruthy()
    expect(validateSummary(summary, videoId)?.code[0]?.code).toContain("def greet")
    expect(validateQuiz(quiz, videoId)?.quiz).toHaveLength(8)
    expect(bundledStudy("not-an-id")).toEqual({})
    expect(formatStudyTime(40)).toBe("0:40")
    expect(formatStudyTime(365)).toBe("6:05")
    expect(formatStudyTime(5045)).toBe("1:24:05")
  })

  it("rejects a brief that is too short", () => {
    const broken = structuredClone(summary)
    broken.sections.splice(0, 2)
    expect(validateSummary(broken, videoId)).toBeNull()
    expect(validateQuiz({ title: "x", quiz: [], codeSource: "transcript" }, videoId)).toBeNull()
  })
})

describe("captions", () => {
  it("prefers Bangla and merges timed cues", () => {
    const chosen = chooseTrack([
      { baseUrl: "https://www.youtube.com/api/timedtext?v=GD07TrnIS0c&lang=en", languageCode: "en" },
      { baseUrl: "https://evil.example/track", languageCode: "bn" },
      { baseUrl: "https://www.youtube.com/api/timedtext?v=GD07TrnIS0c&lang=bn", languageCode: "bn", kind: "asr" },
    ])
    expect(chosen?.languageCode).toBe("bn")
    const cues = parseJson3({
      events: [
        { tStartMs: 1000, segs: [{ utf8: "def" }] },
        { tStartMs: 1800, segs: [{ utf8: " greet" }] },
        { tStartMs: 20000, segs: [{ utf8: "return" }] },
      ],
    })
    expect(cues.map(cue => cue.text)).toEqual(["def greet", "return"])
    expect(parseTimedTextXml(`<transcript><text start="1.2">চা</text><text start="9.0">মডিউল</text></transcript>`).map(cue => cue.t)).toEqual([1, 9])
    expect(cuesToPrompt(mergeCues([{ t: 1, text: "এক" }, { t: 2, text: "দুই" }]))).toBe("[1] এক দুই")
  })
})

describe("gemini request", () => {
  it("keeps a normal note on the transcript and sends video only in video mode", () => {
    const withTranscript = geminiBody({ type: "summary", transcript: "[40] ফাংশন", repair: false, mode: "transcript" })
    const transcriptJson = JSON.stringify(withTranscript)
    expect(transcriptJson).toContain("Bangla")
    expect(transcriptJson).toContain("cannot see the screen")
    expect(transcriptJson).toContain("verbatim")
    expect(transcriptJson).not.toContain("fileData")
    const withVideo = geminiBody({
      type: "summary", transcript: "[40] ফাংশন", repair: false, mode: "video",
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`, segment: { start: 0, end: 900 },
    })
    const part = withVideo.contents[0].parts[0] as { fileData: { fileUri: string }; mediaResolution: { level: string }; videoMetadata: { startOffset: { seconds: number } } }
    expect(part.fileData.fileUri).toBe(`https://www.youtube.com/watch?v=${videoId}`)
    expect(part.mediaResolution).toEqual({ level: "MEDIA_RESOLUTION_LOW" })
    expect(part.videoMetadata.startOffset.seconds).toBe(0)
    expect(videoSegments(2000).map(part => part.end)).toEqual([900, 1800, 2000])
    expect(geminiText({ candidates: [{ content: { parts: [{ text: "{\"ok\":true}" }] } }] })).toBe("{\"ok\":true}")
    expect(geminiText({ promptFeedback: { blockReason: "OTHER" } })).toBeNull()
  })
})

describe("worker", () => {
  it("allows the Pages origin and local dev, and reads the edge IP", () => {
    expect(allowedOrigin("https://raihan-ios.github.io")).toBe("https://raihan-ios.github.io")
    expect(allowedOrigin("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173")
    expect(allowedOrigin("https://evil.example")).toBeNull()
    expect(allowedOrigin("https://raihan-ios.github.io.evil.example")).toBeNull()
    const request = new Request("https://worker.test/api/health", { headers: { "CF-Connecting-IP": "203.0.113.9" } })
    expect(clientAddress(request)).toBe("203.0.113.9")
    expect(studyCacheKey(videoId, "summary")).toBe(`study:v2:${videoId}:summary`)
  })

  it("returns a cached summary without calling Gemini", async () => {
    const kv = memoryKv()
    kv.store.set(studyCacheKey(videoId, "summary"), JSON.stringify(summary))
    const fetchImpl = vi.fn<typeof fetch>()
    const response = await handleRequest(post({ videoId, type: "summary" }, "https://raihan-ios.github.io"), env(kv), { fetchImpl, now: () => 0 })
    expect(response.status).toBe(200)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://raihan-ios.github.io")
    expect(await response.text()).toContain("ফাংশন")
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("uses the transcript when YouTube returns Bangla captions", async () => {
    const kv = memoryKv()
    const bodies: string[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      if (typeof init?.body === "string") bodies.push(init.body)
      if (url.includes("youtubei")) return playerResponse()
      if (url.includes("timedtext")) return new Response(JSON.stringify({ events: [{ tStartMs: 40000, segs: [{ utf8: "ফাংশন কল" }] }] }))
      if (url.includes(":generateContent")) return geminiResult(summary)
      return new Response("missing", { status: 404 })
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), env(kv), { fetchImpl, now: () => 0 })
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain("event: result")
    expect(text).toContain("Writing brief")
    expect(bodies.some(body => body.includes("ফাংশন কল") && !body.includes("fileData"))).toBe(true)
    expect(kv.store.get(studyCacheKey(videoId, "summary"))).toContain(videoId)
  })

  it("does not send the video when captions are blocked and video input is off", async () => {
    const kv = memoryKv()
    let geminiCalls = 0
    const fetchImpl: typeof fetch = async input => {
      const url = String(input)
      if (url.includes(":generateContent")) geminiCalls += 1
      return new Response("blocked", { status: 403 })
    }
    const response = await handleRequest(post({ videoId, type: "quiz" }), env(kv), { fetchImpl, now: () => 0 })
    expect(await response.text()).toContain("prepare script")
    expect(geminiCalls).toBe(0)
  })

  it("falls back to the transcript when an unlisted video returns 403", async () => {
    const kv = memoryKv()
    const bodies: string[] = []
    let geminiCalls = 0
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      const captions = captionResponse(url)
      if (captions) return captions
      if (typeof init?.body === "string") bodies.push(init.body)
      geminiCalls += 1
      if (geminiCalls === 1) {
        return new Response(JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "The caller does not have permission" } }), { status: 403 })
      }
      return geminiResult(summary)
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), { ...env(kv), GEMINI_VIDEO_INPUT: "true" }, { fetchImpl, now: () => 0 })
    const text = await response.text()
    expect(text).toContain("\"codeSource\":\"transcript\"")
    expect(bodies[0]).toContain("fileData")
    expect(bodies[1]).not.toContain("fileData")
    expect(bodies[0]).toContain("MEDIA_RESOLUTION_LOW")
  })

  it("retries a 503 and then returns the note", async () => {
    const kv = memoryKv()
    let geminiCalls = 0
    const fetchImpl: typeof fetch = async input => {
      const captions = captionResponse(String(input))
      if (captions) return captions
      geminiCalls += 1
      return geminiCalls < 3 ? new Response("busy", { status: 503 }) : geminiResult({ ...summary, usageIgnored: true })
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), env(kv), { fetchImpl, now: () => 0, sleep: async () => {} })
    expect(await response.text()).toContain("event: result")
    expect(geminiCalls).toBe(3)
  })

  it("splits a long public video into 15 minute ranges", async () => {
    const kv = memoryKv()
    const seen: number[] = []
    const watching: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.includes("youtubei")) return playerResponse()
      if (url.includes("timedtext")) {
        return new Response(JSON.stringify({ events: [
          { tStartMs: 1000, segs: [{ utf8: "শুরু" }] },
          { tStartMs: 2_000_000, segs: [{ utf8: "শেষ" }] },
        ] }))
      }
      const body = JSON.parse(String(init?.body)) as { contents: { parts: { videoMetadata?: { startOffset?: { seconds?: number } } }[] }[] }
      seen.push(body.contents[0].parts[0].videoMetadata?.startOffset?.seconds ?? -1)
      return geminiResult(summary)
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), { ...env(kv), GEMINI_VIDEO_INPUT: "true" }, { fetchImpl: watching, now: () => 0 })
    expect(await response.text()).toContain("\"codeSource\":\"video\"")
    expect(seen).toEqual([0, 900, 1800])
  })

  it("retries once when the model JSON does not match the schema", async () => {
    const kv = memoryKv()
    let calls = 0
    const fetchImpl: typeof fetch = async input => {
      const captions = captionResponse(String(input))
      if (captions) return captions
      calls += 1
      return geminiResult(calls === 1 ? { title: "খালি" } : summary)
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), env(kv), { fetchImpl, now: () => 0 })
    expect(await response.text()).toContain("event: result")
    expect(calls).toBe(2)
  })

  it("says when the configured model is not available", async () => {
    const kv = memoryKv()
    const fetchImpl: typeof fetch = async input => {
      const url = String(input)
      const captions = captionResponse(url)
      if (captions) return captions
      expect(url).toContain("models/gemini-3.5-flash:generateContent")
      return new Response(JSON.stringify({ error: { message: "models/gemini-3.5-flash is not found for generateContent." } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), env(kv), { fetchImpl, now: () => 0 })
    const text = await response.text()
    expect(text).toContain("event: error")
    expect(text).toContain("gemini-3.5-flash is not available")
    expect(text).toContain("is not found")
  })

  it("includes the fetch error when Gemini cannot be reached", async () => {
    const kv = memoryKv()
    const fetchImpl: typeof fetch = async input => {
      const captions = captionResponse(String(input))
      if (captions) return captions
      throw new TypeError("Failed to fetch")
    }
    const response = await handleRequest(post({ videoId, type: "summary" }), env(kv), { fetchImpl, now: () => 0 })
    const text = await response.text()
    expect(text).toContain("TypeError")
    expect(text).toContain("Failed to fetch")
    expect(text).not.toContain("AIza")
  })

  it("reports a Gemini quota error without a second call", async () => {
    const kv = memoryKv()
    let calls = 0
    const fetchImpl: typeof fetch = async input => {
      const captions = captionResponse(String(input))
      if (captions) return captions
      calls += 1
      return geminiResult({}, 429)
    }
    const response = await handleRequest(post({ videoId, type: "quiz" }), env(kv), { fetchImpl, now: () => 0 })
    expect(await response.text()).toContain("quota")
    expect(calls).toBe(1)
  })

  it("rate limits new generations and still serves cache", async () => {
    const kv = memoryKv()
    const fetchImpl: typeof fetch = async input => {
      if (String(input).includes("youtube.com")) return new Response("", { status: 404 })
      return geminiResult(summary)
    }
    const now = () => Date.parse("2026-12-06T00:30:00Z")
    const address = "203.0.113.9"
    for (let attempt = 0; attempt < RATE_LIMIT; attempt++) {
      const response = await handleRequest(post({ videoId, type: "summary" }, null, address), env(kv), { fetchImpl, now })
      expect(response.status).toBe(200)
      await response.text()
      kv.store.delete(studyCacheKey(videoId, "summary"))
    }
    const blocked = await handleRequest(post({ videoId, type: "summary" }, null, address), env(kv), { fetchImpl, now })
    expect(blocked.status).toBe(429)
    kv.store.set(studyCacheKey(videoId, "summary"), JSON.stringify(summary))
    const cached = await handleRequest(post({ videoId, type: "summary" }, null, address), env(kv), { fetchImpl, now })
    expect(cached.status).toBe(200)
  })

  it("rejects a bad body, a foreign origin, and answers the health check", async () => {
    const kv = memoryKv()
    const deps = { fetchImpl: fetch, now: () => 0 }
    expect((await handleRequest(new Request("https://worker.test/api/generate", { method: "POST", body: "{" }), env(kv), deps)).status).toBe(400)
    const rejected = await handleRequest(post({ videoId: "short", type: "summary" }), env(kv), deps)
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ error: expect.stringContaining("11-character") })
    const denied = await handleRequest(post({ videoId, type: "summary" }, "https://evil.example"), env(kv), deps)
    expect(denied.status).toBe(403)
    const preflight = await handleRequest(new Request("https://worker.test/api/generate", {
      method: "OPTIONS",
      headers: { Origin: "https://raihan-ios.github.io", "Access-Control-Request-Method": "POST" },
    }), env(kv), deps)
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("https://raihan-ios.github.io")
    const health = await handleRequest(new Request("https://worker.test/api/health"), env(kv), deps)
    expect(await health.json()).toMatchObject({ ok: true, model: "gemini-3.5-flash" })
    const missing = await handleRequest(post({ videoId, type: "summary" }), { STUDY_CACHE: kv }, deps)
    expect(await missing.text()).toContain("no Gemini API key")
  })
})

describe("browser client", () => {
  it("parses an SSE stream that arrives in pieces", async () => {
    const encoded = encodeSseEvent("progress", { step: "transcript", progress: 0.2, label: "Fetching transcript" })
      + encodeSseEvent("result", summary)
    const middle = Math.floor(encoded.length / 2)
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(encoded.slice(0, middle)))
        controller.enqueue(new TextEncoder().encode(encoded.slice(middle)))
        controller.close()
      },
    })
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })))
    const labels: string[] = []
    const document = await requestStudy({
      videoId,
      type: "summary",
      base: "https://study.example",
      signal: new AbortController().signal,
      onProgress: update => labels.push(update.label),
    })
    expect(labels).toEqual(["Fetching transcript"])
    expect(document).toMatchObject({ videoId, overview: summary?.overview })
    vi.unstubAllGlobals()
  })

  it("says when the backend is not configured and stores a validated note", async () => {
    await expect(requestStudy({
      videoId, type: "quiz", base: "  ", signal: new AbortController().signal, onProgress: () => {},
    })).rejects.toThrow(/not configured/)
    const store = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
    })
    saveCachedStudy(videoId, "quiz", quiz!)
    expect(cachedStudy(videoId).quiz?.quiz).toHaveLength(8)
    store.set("arc-study-cache-v2", "{")
    expect(cachedStudy(videoId)).toEqual({})
    vi.unstubAllGlobals()
  })
})

function captionResponse(url: string) {
  if (url.includes("youtubei")) return playerResponse()
  if (url.includes("timedtext")) return new Response(JSON.stringify({ events: [{ tStartMs: 40000, segs: [{ utf8: "ফাংশন কল" }] }] }))
  return null
}

function post(body: unknown, origin: string | null = null, ip = "203.0.113.4") {
  const headers = new Headers({ "Content-Type": "application/json", "CF-Connecting-IP": ip })
  if (origin) headers.set("Origin", origin)
  return new Request("https://worker.test/api/generate", { method: "POST", headers, body: JSON.stringify(body) })
}

describe("frame preparation", () => {
  it("drops near-duplicate frames and estimates low-resolution tokens", () => {
    const same = dHashFromGray(new Uint8Array(72).fill(10))
    const changed = dHashFromGray(Uint8Array.from({ length: 72 }, (_, index) => index))
    const kept = keepChanged([
      { t: 0, hash: same },
      { t: 15, hash: same },
      { t: 30, hash: changed },
    ])
    expect(kept.map(frame => frame.t)).toEqual([0, 30])
    expect(estimateTokens(2, 400).total).toBe(2 * 280 + 100)
    expect(mergeSnippets([[
      { title: "greet", code: "def greet():\n    pass", t: 10 },
      { title: "again", code: "def greet():\n    pass", t: 20 },
    ]])).toHaveLength(1)
    expect(dryRunReport({ videoId, sampled: 4, scene: 2, kept: 2, transcriptChars: 400 })).toContain("dry-run: no Gemini call")
    expect(parsePtsTimes("pts_time:12.4")).toEqual([12])
  })
})

describe("sse parser", () => {
  it("keeps a trailing partial event", () => {
    const first = consumeSse("", "event: progress\ndata: {\"step\":\"analyse\"}\n\n")
    expect(first.events.map(event => event.event)).toEqual(["progress"])
    const split = consumeSse("", "event: result\ndata: {\"ok\":true}")
    expect(split.events).toHaveLength(0)
    expect(consumeSse(split.buffer, "\n\n").events[0]?.data).toBe("{\"ok\":true}")
  })
})
