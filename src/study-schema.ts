export const STUDY_CACHE_VERSION = 2

export type StudyType = "summary" | "quiz"
export type StudyStep = "transcript" | "analyse" | "write" | "done"
export type CodeSource = "frames" | "video" | "transcript"

export type StudyPoint = {
  title: string
  body: string
  code?: string
  t: number
}

export type StudySection = {
  title: string
  body: string
  code?: string
  output?: string
  mistakes?: string
  t: number
}

export type ClassCode = {
  title: string
  code: string
  output?: string
  t: number
}

export type SummaryDocument = {
  v: 2
  videoId: string
  title: string
  overview: string
  sections: StudySection[]
  code: ClassCode[]
  takeaways: string[]
  codeSource: CodeSource
}

export type LegacySummary = {
  videoId: string
  title: string
  overview: string
  points: StudyPoint[]
  takeaways: string[]
}

export type QuizQuestion = {
  q: string
  code?: string
  options: string[]
  answer: number
  explain: string
  t: number
}

export type QuizDocument = {
  v: 2
  videoId: string
  title: string
  quiz: QuizQuestion[]
  codeSource: CodeSource
}

export type LegacyQuiz = {
  videoId: string
  title: string
  quiz: QuizQuestion[]
}

export type StudyDocument = SummaryDocument | QuizDocument

export type ProgressUpdate = {
  step: StudyStep
  progress: number
  label: string
}

const VIDEO_ID = /^[\w-]{11}$/
const MAX_TIMESTAMP = 6 * 60 * 60

export function isStudyType(value: unknown): value is StudyType {
  return value === "summary" || value === "quiz"
}

export function isVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID.test(value)
}

export function studyCacheKey(videoId: string, type: StudyType) {
  return `study:v${STUDY_CACHE_VERSION}:${videoId}:${type}`
}

export function isCodeSource(value: unknown): value is CodeSource {
  return value === "frames" || value === "video" || value === "transcript"
}

export function formatStudyTime(value: number) {
  const total = Math.max(0, Math.floor(value))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours) return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

export function stepLabel(step: StudyStep, type: StudyType) {
  if (step === "transcript") return "Fetching transcript"
  if (step === "analyse") return "Analysing"
  if (step === "write") return type === "summary" ? "Writing brief" : "Writing quiz"
  return "Done"
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function text(value: unknown, min: number, max: number) {
  if (typeof value !== "string") return null
  const trimmed = value.replace(/\u0000/g, "").trim()
  if (trimmed.length < min || trimmed.length > max) return null
  return trimmed
}

function timestamp(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  const seconds = Math.floor(value)
  if (seconds < 0 || seconds > MAX_TIMESTAMP) return null
  return seconds
}

function code(value: unknown, max = 8000) {
  if (value == null) return undefined
  if (typeof value !== "string") return null
  const trimmed = value.replace(/\u0000/g, "").replace(/\r\n/g, "\n").trim()
  if (!trimmed) return undefined
  if (trimmed.length > max) return null
  return trimmed
}

export function validateLegacySummary(value: unknown, videoId: string): LegacySummary | null {
  if (!isVideoId(videoId)) return null
  const data = record(value)
  if (!data || data.v === 2 || Array.isArray(data.sections)) return null
  const title = text(data.title, 1, 180)
  const overview = text(data.overview, 1, 1500)
  if (!title || !overview || !Array.isArray(data.points) || !Array.isArray(data.takeaways)) return null
  if (data.points.length < 5 || data.points.length > 8) return null
  if (data.takeaways.length < 3 || data.takeaways.length > 8) return null
  const points: StudyPoint[] = []
  for (const item of data.points) {
    const point = record(item)
    if (!point) return null
    const pointTitle = text(point.title, 1, 180)
    const body = text(point.body, 12, 900)
    const snippet = code(point.code, 1500)
    const t = timestamp(point.t)
    if (!pointTitle || !body || snippet === null || t === null) return null
    points.push(snippet ? { title: pointTitle, body, code: snippet, t } : { title: pointTitle, body, t })
  }
  const takeaways: string[] = []
  for (const item of data.takeaways) {
    const line = text(item, 1, 400)
    if (!line) return null
    takeaways.push(line)
  }
  return { videoId, title, overview, points, takeaways }
}

export function validateSummary(value: unknown, videoId: string): SummaryDocument | null {
  if (!isVideoId(videoId)) return null
  const data = record(value)
  if (!data || data.v === 1 || !isCodeSource(data.codeSource)) return null
  const title = text(data.title, 1, 180)
  const overview = text(data.overview, 40, 2000)
  if (!title || !overview || !Array.isArray(data.sections) || !Array.isArray(data.code) || !Array.isArray(data.takeaways)) return null
  if (data.sections.length < 3 || data.sections.length > 24) return null
  if (data.code.length > 40 || data.takeaways.length < 3 || data.takeaways.length > 8) return null
  const sections: StudySection[] = []
  for (const item of data.sections) {
    const section = record(item)
    if (!section) return null
    const sectionTitle = text(section.title, 1, 160)
    const body = text(section.body, 40, 1600)
    const snippet = code(section.code)
    const output = code(section.output, 800)
    const mistakes = text(section.mistakes, 1, 500)
    const t = timestamp(section.t)
    if (!sectionTitle || !body || snippet === null || output === null || t === null) return null
    if (section.mistakes != null && section.mistakes !== "" && !mistakes) return null
    sections.push({
      title: sectionTitle,
      body,
      t,
      ...(snippet ? { code: snippet } : {}),
      ...(output ? { output } : {}),
      ...(mistakes ? { mistakes } : {}),
    })
  }
  const blocks: ClassCode[] = []
  for (const item of data.code) {
    const block = record(item)
    if (!block) return null
    const blockTitle = text(block.title, 1, 120)
    const snippet = code(block.code)
    const output = code(block.output, 800)
    const t = timestamp(block.t)
    if (!blockTitle || !snippet || output === null || t === null) return null
    blocks.push({ title: blockTitle, code: snippet, t, ...(output ? { output } : {}) })
  }
  const takeaways: string[] = []
  for (const item of data.takeaways) {
    const line = text(item, 1, 400)
    if (!line) return null
    takeaways.push(line)
  }
  return { v: 2, videoId, title, overview, sections, code: blocks, takeaways, codeSource: data.codeSource }
}

function quizQuestions(value: unknown): QuizQuestion[] | null {
  if (!Array.isArray(value) || value.length < 5 || value.length > 10) return null
  const quiz: QuizQuestion[] = []
  for (const item of value) {
    const question = record(item)
    if (!question) return null
    const q = text(question.q, 1, 400)
    const explain = text(question.explain, 1, 400)
    const snippet = code(question.code, 4000)
    const t = timestamp(question.t)
    if (!q || !explain || snippet === null || t === null || !Array.isArray(question.options) || question.options.length !== 4) return null
    if (typeof question.answer !== "number" || !Number.isInteger(question.answer) || question.answer < 0 || question.answer > 3) return null
    const options: string[] = []
    for (const option of question.options) {
      const line = text(option, 1, 300)
      if (!line) return null
      options.push(line)
    }
    quiz.push(snippet
      ? { q, code: snippet, options, answer: question.answer, explain, t }
      : { q, options, answer: question.answer, explain, t })
  }
  return quiz
}

export function validateLegacyQuiz(value: unknown, videoId: string): LegacyQuiz | null {
  if (!isVideoId(videoId)) return null
  const data = record(value)
  if (!data || data.v === 2 || isCodeSource(data.codeSource)) return null
  const title = text(data.title, 1, 180)
  const quiz = quizQuestions(data.quiz)
  if (!title || !quiz) return null
  return { videoId, title, quiz }
}

export function validateQuiz(value: unknown, videoId: string): QuizDocument | null {
  if (!isVideoId(videoId)) return null
  const data = record(value)
  if (!data || !isCodeSource(data.codeSource)) return null
  const title = text(data.title, 1, 180)
  const quiz = quizQuestions(data.quiz)
  if (!title || !quiz) return null
  return { v: 2, videoId, title, quiz, codeSource: data.codeSource }
}

export function validateStudy(value: unknown, videoId: string, type: StudyType) {
  return type === "summary" ? validateSummary(value, videoId) : validateQuiz(value, videoId)
}
