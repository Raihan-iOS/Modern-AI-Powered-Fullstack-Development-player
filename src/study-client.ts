import bundled from "./data/tutorials.json"
import { consumeSse } from "./sse"
import {
  isVideoId, stepLabel, validateLegacyQuiz, validateLegacySummary, validateQuiz, validateStudy, validateSummary,
  type LegacyQuiz, type LegacySummary, type ProgressUpdate, type QuizDocument, type StudyDocument, type StudyStep, type StudyType, type SummaryDocument,
} from "./study-schema"

const STORAGE_KEY = "arc-study-cache-v2"
const MAX_ENTRIES = 24

type CacheEntry = { summary?: SummaryDocument; quiz?: QuizDocument; at: number }
type CacheFile = Record<string, CacheEntry>

export type StudyPair = {
  summary?: SummaryDocument
  quiz?: QuizDocument
  legacySummary?: LegacySummary
  legacyQuiz?: LegacyQuiz
}

export class StudyClientError extends Error {
  constructor(message: string, readonly code: "unconfigured" | "failed" = "failed") {
    super(message)
    this.name = "StudyClientError"
  }
}

export function aiApiBase() {
  const value = import.meta.env.VITE_AI_API_URL
  return typeof value === "string" ? value.trim().replace(/\/$/, "") : ""
}

export function bundledStudy(videoId: string): StudyPair {
  if (!isVideoId(videoId)) return {}
  const entry = (bundled as Record<string, unknown>)[videoId]
  if (!entry) return {}
  const summary = validateSummary(entry, videoId) ?? undefined
  const quiz = validateQuiz(entry, videoId) ?? undefined
  return {
    summary,
    quiz,
    legacySummary: summary ? undefined : validateLegacySummary(entry, videoId) ?? undefined,
    legacyQuiz: quiz ? undefined : validateLegacyQuiz(entry, videoId) ?? undefined,
  }
}

function readCacheFile(): CacheFile {
  if (typeof localStorage === "undefined") return {}
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as CacheFile : {}
  } catch {
    return {}
  }
}

export function cachedStudy(videoId: string): StudyPair {
  if (!isVideoId(videoId)) return {}
  const entry = readCacheFile()[videoId]
  if (!entry) return {}
  return {
    summary: validateSummary(entry.summary, videoId) ?? undefined,
    quiz: validateQuiz(entry.quiz, videoId) ?? undefined,
  }
}

export function saveCachedStudy(videoId: string, type: StudyType, document: StudyDocument) {
  if (typeof localStorage === "undefined" || !isVideoId(videoId)) return
  try {
    const all = readCacheFile()
    const current = all[videoId] ?? { at: 0 }
    const next: CacheEntry = {
      summary: type === "summary" ? document as SummaryDocument : current.summary,
      quiz: type === "quiz" ? document as QuizDocument : current.quiz,
      at: Date.now(),
    }
    all[videoId] = next
    const entries = Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, MAX_ENTRIES)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    /* The note still renders if the browser refuses to store it. */
  }
}

function progressFrom(value: unknown, type: StudyType): ProgressUpdate | null {
  if (!value || typeof value !== "object") return null
  const data = value as { step?: unknown; progress?: unknown; label?: unknown }
  const step = data.step
  if (step !== "transcript" && step !== "analyse" && step !== "write" && step !== "done") return null
  const progress = typeof data.progress === "number" && Number.isFinite(data.progress) ? Math.min(1, Math.max(0, data.progress)) : 0
  const label = typeof data.label === "string" && data.label.trim() ? data.label.trim().slice(0, 120) : stepLabel(step as StudyStep, type)
  return { step, progress, label }
}

async function errorMessage(response: Response) {
  try {
    const body: unknown = await response.json()
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string" && body.error.trim()) {
      return body.error.trim().slice(0, 300)
    }
  } catch { /* The body was not JSON. */ }
  if (response.status === 429) return "Too many study requests from this network. Try again in a little while."
  return `The study service could not finish (HTTP ${response.status}).`
}

export async function requestStudy(options: {
  videoId: string
  type: StudyType
  signal: AbortSignal
  onProgress: (update: ProgressUpdate) => void
  base?: string
}): Promise<StudyDocument> {
  const base = (options.base ?? aiApiBase()).trim().replace(/\/$/, "")
  if (!base) {
    throw new StudyClientError("The AI backend is not configured for this build, so a new summary or quiz can't be generated.", "unconfigured")
  }
  let response: Response
  try {
    response = await fetch(`${base}/api/generate`, {
      method: "POST",
      signal: options.signal,
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ videoId: options.videoId, type: options.type }),
    })
  } catch (error) {
    if (options.signal.aborted) throw error
    throw new StudyClientError("Could not reach the AI backend. Check your connection and try again.")
  }
  if (!response.ok) throw new StudyClientError(await errorMessage(response))
  if (!response.body) throw new StudyClientError("The study service returned an empty response.")

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let result: StudyDocument | null = null
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    const consumed = consumeSse(buffer, decoder.decode(chunk.value, { stream: true }))
    buffer = consumed.buffer
    for (const event of consumed.events) {
      let payload: unknown
      try { payload = JSON.parse(event.data) } catch { continue }
      if (event.event === "progress") {
        const update = progressFrom(payload, options.type)
        if (update) options.onProgress(update)
      } else if (event.event === "error") {
        const message = payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
          ? payload.message.trim().slice(0, 400)
          : "The study service could not finish this video."
        throw new StudyClientError(message || "The study service could not finish this video.")
      } else if (event.event === "result") {
        result = validateStudy(payload, options.videoId, options.type)
        if (!result) throw new StudyClientError("The study service returned a note that did not match the expected shape.")
      }
    }
  }
  if (!result) throw new StudyClientError("The study service closed before it finished. Try again.")
  return result
}
