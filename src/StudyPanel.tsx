import { Clock3, RotateCcw, Sparkles } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { aiApiBase, bundledStudy, cachedStudy, requestStudy, saveCachedStudy, StudyClientError } from "./study-client"
import { formatStudyTime, stepLabel, type ProgressUpdate, type QuizDocument, type QuizQuestion, type StudyStep, type StudyType, type SummaryDocument } from "./study-schema"

type Props = {
  videoId: string | null
  onSeek: (seconds: number) => void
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

function SummaryView({ summary, onSeek }: { summary: SummaryDocument; onSeek: (seconds: number) => void }) {
  return <article className="study-result">
    <h3>{summary.title}</h3>
    <p className="study-overview">{summary.overview}</p>
    <ol className="study-points">
      {summary.points.map(point => <li key={`${point.t}-${point.title}`}>
        <div className="study-point-head">
          <h4>{point.title}</h4>
          <button type="button" className="study-time" onClick={() => onSeek(point.t)}>
            <Clock3 aria-hidden="true" />{formatStudyTime(point.t)}
          </button>
        </div>
        <p>{point.body}</p>
        {point.code && <pre className="study-code"><code>{point.code}</code></pre>}
      </li>)}
    </ol>
    <h4 className="study-subhead">Takeaways</h4>
    <ul className="study-takeaways">
      {summary.takeaways.map(line => <li key={line}>{line}</li>)}
    </ul>
  </article>
}

function QuizView({ quiz, onSeek }: { quiz: QuizDocument; onSeek: (seconds: number) => void }) {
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

  return <article className="study-result">
    <div className="quiz-head">
      <h3>{quiz.title}</h3>
      <p>{index + 1} of {quiz.quiz.length}</p>
    </div>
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
    {question.code && <pre className="study-code"><code>{question.code}</code></pre>}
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
      <button type="button" className="study-time" onClick={() => onSeek(question.t)}>
        <Clock3 aria-hidden="true" />Rewatch at {formatStudyTime(question.t)}
      </button>
    </div>}
  </div>
}

export function StudyPanel({ videoId, onSeek }: Props) {
  const shipped = videoId ? bundledStudy(videoId) : {}
  const stored = videoId ? cachedStudy(videoId) : {}
  const [summary, setSummary] = useState<SummaryDocument | undefined>(shipped.summary ?? stored.summary)
  const [quiz, setQuiz] = useState<QuizDocument | undefined>(shipped.quiz ?? stored.quiz)
  const [view, setView] = useState<StudyType | null>(summary ? "summary" : quiz ? "quiz" : null)
  const [job, setJob] = useState<Job | null>(null)
  const request = useRef<AbortController | null>(null)
  const configured = Boolean(aiApiBase())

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
    const ready = type === "summary" ? summary : quiz
    if (ready) {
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
        <p>A short study brief and a quiz. Prose is Bangla; code and technical terms stay in English.</p>
      </div>
    </header>
    {!videoId && <p className="study-note">Summaries and quizzes are for YouTube videos in the library.</p>}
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
      {view === "summary" && summary && <SummaryView summary={summary} onSeek={onSeek} />}
      {view === "quiz" && quiz && <QuizView key={quiz.videoId} quiz={quiz} onSeek={onSeek} />}
    </>}
  </section>
}
