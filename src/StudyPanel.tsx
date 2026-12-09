import { Check, Clock3, Copy, RotateCcw, Sparkles } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { aiApiBase, bundledStudy, cachedStudy, requestStudy, saveCachedStudy, StudyClientError } from "./study-client"
import { formatStudyTime, stepLabel, type CodeSource, type LegacyQuiz, type LegacySummary, type ProgressUpdate, type QuizDocument, type QuizQuestion, type StudyStep, type StudyType, type SummaryDocument } from "./study-schema"

type Props = {
  videoId: string | null
  onSeek: (seconds: number) => void
  onAttachYouTube?: (link: string) => string | null
}

type Job = ProgressUpdate & { type: StudyType; error: string }

const STEP_ORDER: StudyStep[] = ["transcript", "analyse", "write", "done"]

function stepState(current: StudyStep, error: string, step: StudyStep) {
  if (error && step === current) return "error"
  const currentIndex = STEP_ORDER.indexOf(current)
  const index = STEP_ORDER.indexOf(step)
  if (index < currentIndex) return "done"
  if (index === currentIndex) return error ? "error" : "active"
  return "waiting"
}

function codeNote(source: CodeSource | "legacy") {
  if (source === "transcript") return "On-screen code could not be read. This video is unlisted or private, so the note follows the spoken transcript only and code typed on screen may be missing."
  if (source === "legacy") return "This is the short note shipped with the player. It does not include every code block shown on screen."
  return ""
}

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
    } catch {
      const area = document.createElement("textarea")
      area.value = code
      document.body.append(area)
      area.select()
      document.execCommand("copy")
      area.remove()
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }
  return <div className="study-code-wrap">
    <button type="button" className="study-copy" onClick={() => void copy()}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "Copied" : "Copy"}</button>
    <pre className="study-code"><code>{code}</code></pre>
  </div>
}

function TimeButton({ seconds, onSeek, label }: { seconds: number; onSeek: (seconds: number) => void; label?: string }) {
  const stamp = formatStudyTime(seconds)
  return <button type="button" className="study-time" onClick={() => onSeek(seconds)}>
    <Clock3 aria-hidden="true" />{label ? `${label} ${stamp}` : stamp}
  </button>
}

function SummaryView({ summary, onSeek }: { summary: SummaryDocument; onSeek: (seconds: number) => void }) {
  const note = codeNote(summary.codeSource)
  return <article className="study-result" data-code-source={summary.codeSource}>
    <h3>{summary.title}</h3>
    {note && <p className="study-warning" role="note">{note}</p>}
    <p className="study-overview">{summary.overview}</p>
    <ol className="study-points">
      {summary.sections.map(section => <li key={`${section.t}-${section.title}`}>
        <div className="study-point-head">
          <h4>{section.title}</h4>
          <TimeButton seconds={section.t} onSeek={onSeek} />
        </div>
        <p>{section.body}</p>
        {section.code && <CodeBlock code={section.code} />}
        {section.output && <p className="study-output"><span>Output</span> {section.output}</p>}
        {section.mistakes && <p className="study-mistake"><span>Common mistake</span> {section.mistakes}</p>}
      </li>)}
    </ol>
    {summary.code.length > 0 && <>
      <h4 className="study-subhead">All code from this class</h4>
      <ol className="study-points">
        {summary.code.map(block => <li key={`${block.t}-${block.title}`}>
          <div className="study-point-head">
            <h4>{block.title}</h4>
            <TimeButton seconds={block.t} onSeek={onSeek} />
          </div>
          <CodeBlock code={block.code} />
          {block.output && <p className="study-output"><span>Output</span> {block.output}</p>}
        </li>)}
      </ol>
    </>}
    <h4 className="study-subhead">Takeaways</h4>
    <ul className="study-takeaways">
      {summary.takeaways.map(line => <li key={line}>{line}</li>)}
    </ul>
  </article>
}

function LegacySummaryView({ summary, onSeek }: { summary: LegacySummary; onSeek: (seconds: number) => void }) {
  return <article className="study-result" data-code-source="legacy">
    <h3>{summary.title}</h3>
    <p className="study-warning" role="note">{codeNote("legacy")}</p>
    <p className="study-overview">{summary.overview}</p>
    <ol className="study-points">
      {summary.points.map(point => <li key={`${point.t}-${point.title}`}>
        <div className="study-point-head">
          <h4>{point.title}</h4>
          <TimeButton seconds={point.t} onSeek={onSeek} />
        </div>
        <p>{point.body}</p>
        {point.code && <CodeBlock code={point.code} />}
      </li>)}
    </ol>
    <h4 className="study-subhead">Takeaways</h4>
    <ul className="study-takeaways">
      {summary.takeaways.map(line => <li key={line}>{line}</li>)}
    </ul>
  </article>
}

function QuizView({ quiz, onSeek, legacy = false }: { quiz: QuizDocument | LegacyQuiz; onSeek: (seconds: number) => void; legacy?: boolean }) {
  const note = legacy ? codeNote("legacy") : "codeSource" in quiz ? codeNote(quiz.codeSource) : ""
  const [index, setIndex] = useState(0)
  const [picks, setPicks] = useState<Record<number, number>>({})
  const question = quiz.quiz[index]
  const picked = picks[index]
  const answered = Object.keys(picks).length
  const score = quiz.quiz.filter((item, itemIndex) => picks[itemIndex] === item.answer).length
  const finished = answered === quiz.quiz.length

  function choose(option: number) {
    if (picked !== undefined) return
    setPicks(current => ({ ...current, [index]: option }))
  }

  return <article className="study-result" data-code-source={legacy ? "legacy" : "codeSource" in quiz ? quiz.codeSource : "legacy"}>
    <div className="quiz-head">
      <h3>{quiz.title}</h3>
      <p>{index + 1} of {quiz.quiz.length}</p>
    </div>
    {note && <p className="study-warning" role="note">{note}</p>}
    {question && <QuestionCard question={question} picked={picked} onChoose={choose} onSeek={onSeek} />}
    <div className="quiz-nav">
      <button type="button" className="drawer-button" onClick={() => setIndex(current => Math.max(0, current - 1))} disabled={index === 0}>Previous</button>
      <button type="button" className="drawer-button" onClick={() => setIndex(current => Math.min(quiz.quiz.length - 1, current + 1))} disabled={index === quiz.quiz.length - 1}>Next</button>
    </div>
    {finished && <p className="quiz-score" role="status">Score {score}/{quiz.quiz.length}</p>}
  </article>
}

function QuestionCard({ question, picked, onChoose, onSeek }: { question: QuizQuestion; picked: number | undefined; onChoose: (option: number) => void; onSeek: (seconds: number) => void }) {
  const revealed = picked !== undefined
  return <div className="quiz-card">
    <p className="quiz-question">{question.q}</p>
    {question.code && <CodeBlock code={question.code} />}
    <div className="quiz-options" role="group" aria-label="Answers">
      {question.options.map((option, optionIndex) => {
        const correct = revealed && optionIndex === question.answer
        const wrong = revealed && optionIndex === picked && picked !== question.answer
        return <button
          type="button"
          key={`${optionIndex}-${option}`}
          className={`quiz-option${correct ? " correct" : ""}${wrong ? " wrong" : ""}`}
          aria-pressed={picked === optionIndex}
          disabled={revealed}
          onClick={() => onChoose(optionIndex)}
        >{option}</button>
      })}
    </div>
    {revealed && <div className="quiz-feedback">
      <p>{picked === question.answer ? "Correct." : "Not quite."} {question.explain}</p>
      <TimeButton seconds={question.t} onSeek={onSeek} label="Rewatch at" />
    </div>}
  </div>
}

export function StudyPanel({ videoId, onSeek, onAttachYouTube }: Props) {
  const shipped = videoId ? bundledStudy(videoId) : {}
  const stored = videoId ? cachedStudy(videoId) : {}
  const configured = Boolean(aiApiBase())
  const [summary, setSummary] = useState<SummaryDocument | undefined>(shipped.summary ?? stored.summary)
  const [quiz, setQuiz] = useState<QuizDocument | undefined>(shipped.quiz ?? stored.quiz)
  const [legacySummary, setLegacySummary] = useState<LegacySummary | undefined>(!configured && !summary ? shipped.legacySummary : undefined)
  const [legacyQuiz, setLegacyQuiz] = useState<LegacyQuiz | undefined>(!configured && !quiz ? shipped.legacyQuiz : undefined)
  const [view, setView] = useState<StudyType | null>(summary || legacySummary ? "summary" : quiz || legacyQuiz ? "quiz" : null)
  const [job, setJob] = useState<Job | null>(null)
  const request = useRef<AbortController | null>(null)
  const [link, setLink] = useState("")
  const [linkError, setLinkError] = useState("")
  const seenVideo = useRef(videoId)
  useEffect(() => {
    if (seenVideo.current === videoId) return
    seenVideo.current = videoId
    const nextShipped = videoId ? bundledStudy(videoId) : {}
    const nextStored = videoId ? cachedStudy(videoId) : {}
    const nextSummary = nextShipped.summary ?? nextStored.summary
    const nextQuiz = nextShipped.quiz ?? nextStored.quiz
    setSummary(nextSummary)
    setQuiz(nextQuiz)
    setLegacySummary(!aiApiBase() && !nextSummary ? nextShipped.legacySummary : undefined)
    setLegacyQuiz(!aiApiBase() && !nextQuiz ? nextShipped.legacyQuiz : undefined)
    setView(nextSummary || (!aiApiBase() && nextShipped.legacySummary) ? "summary" : nextQuiz || (!aiApiBase() && nextShipped.legacyQuiz) ? "quiz" : null)
    setJob(null)
    setLink("")
    setLinkError("")
  }, [videoId])

  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    if (!job || job.error || job.step === "done") return
    const cap = job.step === "transcript" ? 0.3 : job.step === "analyse" ? 0.68 : 0.9
    const timer = window.setInterval(() => {
      setJob(current => {
        if (!current || current.error || current.step === "done" || current.progress >= cap) return current
        return { ...current, progress: Math.min(cap, current.progress + 0.012) }
      })
    }, 450)
    return () => window.clearInterval(timer)
  }, [job?.step, job?.error, job?.type])

  async function generate(type: StudyType) {
    if (!videoId) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setView(type)
    setJob({
      type,
      step: "transcript",
      progress: 0.06,
      label: stepLabel("transcript", type),
      error: "",
    })
    try {
      const document = await requestStudy({
        videoId,
        type,
        signal: controller.signal,
        onProgress: update => setJob(current => current && current.type === type ? { ...current, ...update, error: "" } : current),
      })
      if (controller.signal.aborted) return
      if (type === "summary") setSummary(document as SummaryDocument)
      else setQuiz(document as QuizDocument)
      saveCachedStudy(videoId, type, document)
      setJob(null)
    } catch (error) {
      if (controller.signal.aborted) return
      if (type === "summary" && shipped.legacySummary) setLegacySummary(shipped.legacySummary)
      if (type === "quiz" && shipped.legacyQuiz) setLegacyQuiz(shipped.legacyQuiz)
      const message = error instanceof StudyClientError
        ? error.message
        : error instanceof Error && error.name === "TypeError"
          ? "Could not reach the AI backend. Check your connection and try again."
          : "Could not generate this. Try again."
      setJob(current => current && current.type === type ? { ...current, error: message } : { type, step: "transcript", progress: 0, label: "Fetching transcript", error: message })
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  function open(type: StudyType) {
    setView(type)
    const ready = type === "summary" ? summary || legacySummary : quiz || legacyQuiz
    if (ready && (type === "summary" ? summary || !configured : quiz || !configured)) {
      if (job?.type === type) setJob(null)
      return
    }
    if (job && !job.error && job.type === type) return
    void generate(type)
  }

  return <section className="study-panel" aria-labelledby="study-heading" aria-busy={Boolean(job && !job.error)} data-backend={configured ? "on" : "off"}>
    <header className="study-head">
      <Sparkles aria-hidden="true" />
      <div>
        <h2 id="study-heading">AI</h2>
        <p>A class note and a quiz. Prose is Bangla; code and technical terms stay in English.</p>
      </div>
    </header>
    {!videoId && <form className="study-attach" onSubmit={event => {
      event.preventDefault()
      if (!onAttachYouTube) { setLinkError("Paste a YouTube link."); return }
      const message = onAttachYouTube(link)
      if (message) setLinkError(message)
    }}>
      <p>এই লিঙ্কে YouTube ভিডিও আইডি নেই, তাই সারাংশ বা কুইজের জন্য কিছু পাঠানো হবে না। This link has no YouTube video id, so Make Summary does not call Gemini. Paste the YouTube link and then use Make Summary or Quiz.</p>
      <label htmlFor="study-youtube">YouTube link</label>
      <input id="study-youtube" placeholder="https://youtu.be/…" value={link} onChange={event => { setLink(event.target.value); setLinkError("") }} />
      <button className="primary-button" type="submit">Use this video</button>
      {linkError && <span role="alert">{linkError}</span>}
    </form>}
    {videoId && <>
      <div className="study-actions">
        <button type="button" className="study-choice" aria-pressed={view === "summary"} onClick={() => open("summary")}>Make Summary</button>
        <button type="button" className="study-choice" aria-pressed={view === "quiz"} onClick={() => open("quiz")}>Quiz</button>
      </div>
      {!configured && <p className="study-note">The AI backend is not configured for this build. Notes that ship with the player still open. New summaries and quizzes need the worker URL.</p>}
      {job && view === job.type && !job.error && <div className="study-status">
        <ol className="study-steps">
          {STEP_ORDER.map(step => <li key={step} data-state={stepState(job.step, job.error, step)}>{stepLabel(step, job.type)}</li>)}
        </ol>
        <div className="study-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)} aria-valuetext={job.label}>
          <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
        </div>
        <p>{job.label}</p>
      </div>}
      {job && view === job.type && job.error && <div className="study-error" role="alert">
        <p>{job.error}</p>
        <button type="button" className="drawer-button" onClick={() => void generate(job.type)}><RotateCcw aria-hidden="true" />Retry</button>
      </div>}
      {configured && !summary && shipped.legacySummary && view !== "summary" && <p className="study-note">A short offline note exists for this class. Make Summary asks the backend for a fuller transcript note. On-screen code still needs the prepare script.</p>}
      {view === "summary" && summary && <SummaryView summary={summary} onSeek={onSeek} />}
      {view === "summary" && !summary && legacySummary && <LegacySummaryView summary={legacySummary} onSeek={onSeek} />}
      {view === "quiz" && quiz && <QuizView key={quiz.videoId} quiz={quiz} onSeek={onSeek} />}
      {view === "quiz" && !quiz && legacyQuiz && <QuizView key={`${legacyQuiz.videoId}-legacy`} quiz={legacyQuiz} onSeek={onSeek} legacy />}
    </>}
  </section>
}
