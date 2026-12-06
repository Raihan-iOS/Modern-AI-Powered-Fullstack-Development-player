import { validateStudy, type CodeSource, type ProgressUpdate, type QuizDocument, type StudyDocument, type StudyType, type SummaryDocument } from "../../src/study-schema"
import { callGemini, parseModelJson, type StudyMode, type TokenUsage, StudyError } from "./gemini"
import { cuesToPrompt, fetchTranscript, transcriptWindow, type Cue } from "./transcript"

export const SEGMENT_SECONDS = 15 * 60

export function videoInputEnabled(value: string | undefined) {
  return /^(1|true|on|yes)$/i.test(value?.trim() ?? "")
}

export function videoSegments(duration: number, window = SEGMENT_SECONDS) {
  if (duration <= window) return [{ start: 0, end: Math.max(1, Math.floor(duration)) }]
  const segments: { start: number; end: number }[] = []
  for (let start = 0; start < duration; start += window) {
    segments.push({ start, end: Math.min(duration, start + window) })
  }
  return segments
}

export function mergeSummaries(parts: SummaryDocument[], codeSource: CodeSource): SummaryDocument {
  const first = parts[0]
  const sections = parts.flatMap(part => part.sections).sort((a, b) => a.t - b.t).slice(0, 24)
  const seen = new Set<string>()
  const code = []
  for (const block of parts.flatMap(part => part.code).sort((a, b) => a.t - b.t)) {
    const key = block.code.replace(/\s+/g, "")
    if (!key || seen.has(key)) continue
    seen.add(key)
    code.push(block)
    if (code.length === 40) break
  }
  const takeaways: string[] = []
  for (const line of parts.flatMap(part => part.takeaways)) {
    if (!takeaways.includes(line)) takeaways.push(line)
    if (takeaways.length === 8) break
  }
  const overview = parts.map(part => part.overview).filter((line, index, all) => all.indexOf(line) === index).join("\n\n").slice(0, 2000)
  return { v: 2, videoId: first.videoId, title: first.title, overview, sections, code, takeaways, codeSource }
}

export function mergeQuizzes(parts: QuizDocument[], codeSource: CodeSource): QuizDocument {
  const seen = new Set<string>()
  const quiz = []
  for (const question of parts.flatMap(part => part.quiz)) {
    if (seen.has(question.q)) continue
    seen.add(question.q)
    quiz.push(question)
    if (quiz.length === 10) break
  }
  return { v: 2, videoId: parts[0].videoId, title: parts[0].title, quiz, codeSource }
}

function addUsage(total: TokenUsage, next: TokenUsage | null) {
  if (!next) return total
  total.prompt += next.prompt
  total.output += next.output
  total.total += next.total
  return total
}

export async function generateStudy(options: {
  videoId: string
  type: StudyType
  apiKey: string
  model: string
  videoInput?: boolean
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  onProgress?: (update: ProgressUpdate) => void
}): Promise<StudyDocument> {
  if (!options.apiKey.trim()) throw new StudyError("The study service has no Gemini API key.", 500)
  const fetchImpl = options.fetchImpl ?? fetch
  const report = (step: ProgressUpdate["step"], progress: number, label?: string) => {
    options.onProgress?.({
      step,
      progress,
      label: label ?? (step === "transcript" ? "Fetching transcript" : step === "analyse" ? "Analysing" : step === "write" ? (options.type === "summary" ? "Writing brief" : "Writing quiz") : "Done"),
    })
  }

  report("transcript", 0.1)
  const cues = await fetchTranscript(options.videoId, fetchImpl)
  const transcript = cues?.length ? cuesToPrompt(cues) : null
  if (!transcript && !options.videoInput) {
    throw new StudyError("No transcript was available, and watching YouTube is turned off. Unlisted class videos cannot be opened by Gemini. Use the prepare script to read on-screen code.")
  }

  const duration = cues?.length ? cues[cues.length - 1].t : 0
  const watch = Boolean(options.videoInput) && !(options.type === "quiz" && duration > SEGMENT_SECONDS)
  const usage: TokenUsage = { prompt: 0, output: 0, total: 0 }
  let document: StudyDocument
  let source: CodeSource = "transcript"
  if (watch) {
    try {
      report("analyse", 0.36, "Reading the video")
      document = await generateWatched({ ...options, fetchImpl, cues, transcript, duration, usage, report })
      source = "video"
    } catch (error) {
      if (!(error instanceof StudyError) || error.kind !== "permission" || !transcript) throw error
      report("analyse", 0.46, "Video is not public, using the transcript")
      document = await generateText({ ...options, fetchImpl, transcript, mode: "transcript", source: "transcript", usage, report })
      source = "transcript"
    }
  } else {
    report("analyse", 0.36)
    document = await generateText({ ...options, fetchImpl, transcript: transcript ?? "", mode: "transcript", source: "transcript", usage, report })
  }
  console.log(`study tokens video=${options.videoId} type=${options.type} model=${options.model} source=${source} prompt=${usage.prompt} output=${usage.output} total=${usage.total}`)
  return document
}

async function generateWatched(options: {
  videoId: string
  type: StudyType
  apiKey: string
  model: string
  fetchImpl: typeof fetch
  sleep?: (ms: number) => Promise<void>
  cues: Cue[] | null
  transcript: string | null
  duration: number
  usage: TokenUsage
  report: (step: ProgressUpdate["step"], progress: number, label?: string) => void
}): Promise<StudyDocument> {
  const ranged = options.duration > SEGMENT_SECONDS
  const segments = ranged ? videoSegments(options.duration) : [undefined]
  const parts: StudyDocument[] = []
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]
    const window = segment && options.transcript ? transcriptWindow(options.transcript, segment.start, segment.end) : options.transcript
    options.report("write", 0.5 + (index / segments.length) * 0.35, `${options.type === "summary" ? "Writing brief" : "Writing quiz"} (${index + 1}/${segments.length})`)
    parts.push(await ask({
      ...options,
      transcript: window,
      mode: "video",
      source: "video",
      segment,
    }))
  }
  if (options.type === "summary") return mergeSummaries(parts as SummaryDocument[], "video")
  const quiz = mergeQuizzes(parts as QuizDocument[], "video")
  if (quiz.quiz.length < 5) throw new StudyError("The model returned a quiz that did not match the expected shape. Try again.")
  return quiz
}

async function generateText(options: {
  videoId: string
  type: StudyType
  apiKey: string
  model: string
  fetchImpl: typeof fetch
  sleep?: (ms: number) => Promise<void>
  transcript: string
  mode: StudyMode
  source: CodeSource
  extra?: string
  usage: TokenUsage
  report: (step: ProgressUpdate["step"], progress: number, label?: string) => void
}): Promise<StudyDocument> {
  options.report("write", 0.62)
  return ask(options)
}

async function ask(options: {
  videoId: string
  type: StudyType
  apiKey: string
  model: string
  fetchImpl: typeof fetch
  sleep?: (ms: number) => Promise<void>
  transcript: string | null
  mode: StudyMode
  source: CodeSource
  extra?: string
  segment?: { start: number; end: number }
  usage: TokenUsage
}): Promise<StudyDocument> {
  const youtubeUrl = `https://www.youtube.com/watch?v=${options.videoId}`
  const first = await callGemini({
    fetchImpl: options.fetchImpl, apiKey: options.apiKey, model: options.model, sleep: options.sleep,
    type: options.type, transcript: options.transcript, repair: false, mode: options.mode,
    youtubeUrl, segment: options.segment, extra: options.extra,
  })
  addUsage(options.usage, first.usage)
  const parsed = readModel(options.type, options.videoId, first.text, options.source)
  if (parsed) return parsed
  const second = await callGemini({
    fetchImpl: options.fetchImpl, apiKey: options.apiKey, model: options.model, sleep: options.sleep,
    type: options.type, transcript: options.transcript, repair: true, mode: options.mode,
    youtubeUrl, segment: options.segment, extra: options.extra,
  })
  addUsage(options.usage, second.usage)
  const repaired = readModel(options.type, options.videoId, second.text, options.source)
  if (!repaired) throw new StudyError("The model returned a study note that did not match the expected shape. Try again.")
  return repaired
}

function readModel(type: StudyType, videoId: string, text: string, source: CodeSource) {
  try {
    const parsed = parseModelJson(text)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    ;(parsed as { codeSource?: CodeSource }).codeSource = source
    return validateStudy(parsed, videoId, type)
  } catch {
    return null
  }
}
