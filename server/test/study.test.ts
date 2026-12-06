import { describe, expect, it, vi } from "vitest"
import bundled from "../../src/data/tutorials.json"
import { bundledStudy, cachedStudy, requestStudy, saveCachedStudy } from "../../src/study-client"
import { consumeSse, encodeSseEvent } from "../../src/sse"
import { formatStudyTime, studyCacheKey, validateQuiz, validateSummary } from "../../src/study-schema"
import { geminiBody, geminiText } from "../worker/gemini"
import { allowedOrigin, clientAddress, RATE_LIMIT, type StudyKv } from "../worker/http"
import { handleRequest, type Env } from "../worker/index"
import { chooseTrack, cuesToPrompt, mergeCues, parseJson3, parseTimedTextXml } from "../worker/transcript"

const videoId = "GD07TrnIS0c"
const entry = (bundled as Record<string, unknown>)[videoId]
const summary = validateSummary(entry, videoId)
const quiz = validateQuiz(entry, videoId)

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
  it("matches the study schema", () => {
    expect(summary?.points).toHaveLength(8)
    expect(summary?.takeaways.length).toBeGreaterThanOrEqual(3)
    expect(quiz?.quiz).toHaveLength(8)
    expect(quiz?.quiz.every(question => question.options.length === 4)).toBe(true)
    expect(bundledStudy(videoId).summary?.overview).toContain("ফাংশন")
    expect(bundledStudy(videoId).quiz?.quiz[0]?.q).toBeTruthy()
    expect(bundledStudy("not-an-id")).toEqual({})
    expect(formatStudyTime(40)).toBe("0:40")
    expect(formatStudyTime(365)).toBe("6:05")
    expect(formatStudyTime(5045)).toBe("1:24:05")
  })

  it("rejects a brief that is too short", () => {
    const broken = structuredClone(summary)
    broken?.points.splice(0, 4)
    expect(validateSummary(broken, videoId)).toBeNull()
    expect(validateQuiz({ title: "x", quiz: [] }, videoId)).toBeNull()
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
  it("sends a transcript as text and a video URL as fileData", () => {
    const withTranscript = geminiBody({ type: "summary", youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`, transcript: "[40] ফাংশন", repair: false })
    expect(JSON.stringify(withTranscript)).toContain("Bangla")
    expect(JSON.stringify(withTranscript)).not.toContain("fileData")
    const withVideo = geminiBody({ type: "quiz", youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`, transcript: null, repair: true })
    const part = withVideo.contents[0].parts[0] as { fileData: { fileUri: string; mimeType: string } }
    expect(part.fileData).toEqual({ mimeType: "video/mp4", fileUri: `https://www.youtube.com/watch?v=${videoId}` })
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
    expect(studyCacheKey(videoId, "summary")).toBe(`study:${videoId}:summary`)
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

  it("falls back to the YouTube URL when captions are blocked", async () => {
    const kv = memoryKv()
    const bodies: string[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      if (typeof init?.body === "string") bodies.push(init.body)
      if (url.includes("youtube.com")) return new Response("blocked", { status: 403 })
      if (url.includes(":generateContent")) return geminiResult(quiz)
      return new Response("missing", { status: 404 })
    }
    const response = await handleRequest(post({ videoId, type: "quiz" }), env(kv), { fetchImpl, now: () => 0 })
    expect(await response.text()).toContain("event: result")
    const request = JSON.parse(bodies.find(body => body.includes("fileData")) ?? "{}") as { contents: { parts: { fileData?: { fileUri: string } }[] }[] }
    expect(request.contents[0].parts[0].fileData?.fileUri).toBe(`https://www.youtube.com/watch?v=${videoId}`)
  })

  it("retries once when the model JSON does not match the schema", async () => {
    const kv = memoryKv()
    let calls = 0
    const fetchImpl: typeof fetch = async input => {
      const url = String(input)
      if (url.includes("youtube.com")) return new Response("blocked", { status: 403 })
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
      if (url.includes("youtube.com")) return new Response("", { status: 404 })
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

  it("reports a Gemini quota error without a second call", async () => {
    const kv = memoryKv()
    let calls = 0
    const fetchImpl: typeof fetch = async input => {
      if (String(input).includes("youtube.com")) return new Response("", { status: 404 })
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
    expect((await handleRequest(post({ videoId: "short", type: "summary" }), env(kv), deps)).status).toBe(400)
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
    store.set("arc-study-cache-v1", "{")
    expect(cachedStudy(videoId)).toEqual({})
    vi.unstubAllGlobals()
  })
})

function post(body: unknown, origin: string | null = null, ip = "203.0.113.4") {
  const headers = new Headers({ "Content-Type": "application/json", "CF-Connecting-IP": ip })
  if (origin) headers.set("Origin", origin)
  return new Request("https://worker.test/api/generate", { method: "POST", headers, body: JSON.stringify(body) })
}

describe("sse parser", () => {
  it("keeps a trailing partial event", () => {
    const first = consumeSse("", "event: progress\ndata: {\"step\":\"analyse\"}\n\n")
    expect(first.events.map(event => event.event)).toEqual(["progress"])
    const split = consumeSse("", "event: result\ndata: {\"ok\":true}")
    expect(split.events).toHaveLength(0)
    expect(consumeSse(split.buffer, "\n\n").events[0]?.data).toBe("{\"ok\":true}")
  })
})
