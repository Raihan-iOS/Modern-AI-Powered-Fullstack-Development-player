import { encodeSseEvent } from "../../src/sse"
import { isStudyType, isVideoId, stepLabel, studyCacheKey, validateStudy, type ProgressUpdate, type StudyType } from "../../src/study-schema"
import { DEFAULT_GEMINI_MODEL, StudyError } from "./gemini"
import { clientAddress, corsHeaders, jsonResponse, takeRateToken, type StudyKv } from "./http"
import { generateStudy, videoInputEnabled } from "./pipeline"

export interface Env {
  STUDY_CACHE: StudyKv
  GEMINI_API_KEY?: string
  GEMINI_MODEL?: string
  GEMINI_VIDEO_INPUT?: string
  ALLOWED_ORIGINS?: string
}

type Deps = {
  fetchImpl: typeof fetch
  now: () => number
  sleep?: (ms: number) => Promise<void>
}

const encoder = new TextEncoder()

export async function handleRequest(request: Request, env: Env, deps: Deps = { fetchImpl: fetch, now: () => Date.now() }): Promise<Response> {
  const url = new URL(request.url)
  const origin = request.headers.get("Origin")
  const extra = (env.ALLOWED_ORIGINS ?? "").split(",").map(item => item.trim()).filter(Boolean)
  const cors = corsHeaders(origin, extra)

  if (request.method === "OPTIONS") {
    if (origin && !cors) return new Response(null, { status: 403 })
    return new Response(null, { status: 204, headers: { ...cors } })
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    return jsonResponse({ ok: true, model: env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL, videoInput: videoInputEnabled(env.GEMINI_VIDEO_INPUT) }, 200, cors)
  }

  if (url.pathname !== "/api/generate") return jsonResponse({ error: "Not found." }, 404, cors)
  if (request.method !== "POST") return jsonResponse({ error: "Use POST." }, 405, cors)
  if (origin && !cors) return jsonResponse({ error: "This origin is not allowed." }, 403, cors)

  const raw = await request.text()
  if (raw.length > 2000) return jsonResponse({ error: "Request is too large." }, 413, cors)
  let body: unknown
  try { body = JSON.parse(raw) } catch { return jsonResponse({ error: "Send JSON with videoId and type." }, 400, cors) }
  const videoId = body && typeof body === "object" ? (body as { videoId?: unknown }).videoId : undefined
  const type = body && typeof body === "object" ? (body as { type?: unknown }).type : undefined
  if (!isStudyType(type)) return jsonResponse({ error: "type must be summary or quiz." }, 400, cors)
  if (!isVideoId(videoId)) {
    return jsonResponse({ error: "videoId must be an 11-character YouTube id. A googlevideo stream link cannot be summarized." }, 400, cors)
  }

  let cached: string | null
  try {
    cached = await env.STUDY_CACHE.get(studyCacheKey(videoId, type))
  } catch {
    return jsonResponse({ error: "The study cache is unavailable." }, 503, cors)
  }
  const stored = readCached(cached, videoId, type)
  if (stored) return eventStream(cors, async send => {
    send("progress", { step: "done", progress: 1, label: stepLabel("done", type) })
    send("result", stored)
  })

  let allowed: boolean
  try {
    allowed = await takeRateToken(env.STUDY_CACHE, clientAddress(request), deps.now())
  } catch {
    return jsonResponse({ error: "The study service could not check the rate limit." }, 503, cors)
  }
  if (!allowed) return jsonResponse({ error: "Too many study requests from this network. Try again in a little while." }, 429, cors)

  const apiKey = env.GEMINI_API_KEY?.trim() ?? ""
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
  return eventStream(cors, async send => {
    try {
      const document = await generateStudy({
        videoId,
        type,
        apiKey,
        model,
        videoInput: videoInputEnabled(env.GEMINI_VIDEO_INPUT),
        fetchImpl: deps.fetchImpl,
        sleep: deps.sleep,
        onProgress: update => send("progress", update),
      })
      try {
        await env.STUDY_CACHE.put(studyCacheKey(videoId, type), JSON.stringify(document))
      } catch {
        console.error("study cache put failed")
      }
      send("progress", { step: "done", progress: 1, label: stepLabel("done", type) } satisfies ProgressUpdate)
      send("result", document)
    } catch (error) {
      const message = error instanceof StudyError ? error.message : "Could not generate this study note. Try again."
      send("error", { message })
    }
  })
}

function readCached(raw: string | null, videoId: string, type: StudyType) {
  if (!raw) return null
  try { return validateStudy(JSON.parse(raw), videoId, type) } catch { return null }
}

function eventStream(cors: Record<string, string> | null, run: (send: (event: string, data: unknown) => void) => Promise<void>) {
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(encodeSseEvent(event, data)))
      }
      try {
        await run(send)
      } catch {
        send("error", { message: "Could not generate this study note. Try again." })
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      ...cors,
    },
  })
}

export default {
  fetch(request: Request, env: Env) {
    return handleRequest(request, env)
  },
}
