import { Clock3, FileText, Sparkles } from "lucide-react"
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react"
import { analyzeVideo, MAX_VIDEO_BYTES, type VideoAnalysis } from "./analysis-client"
import type { PlaylistItem } from "./PlaylistDrawer"

const MAX_CAPTIONS = 250000
const evidenceLabels = { video: "From the YouTube video", captions: "From captions only", clip: "From the uploaded clip", file: "From the uploaded video" }

type Props = {
  item: PlaylistItem
  youtubeUrl?: string
  apiKey: string
  onKeyChange: (key: string) => void
  onSave: (id: string, analysis: VideoAnalysis) => void
  onSeek: (seconds: number) => void
  duration: number
}

export function AnalysisPanel({ item, youtubeUrl, apiKey, onKeyChange, onSave, onSeek, duration }: Props) {
  const [captions, setCaptions] = useState("")
  const [language, setLanguage] = useState("English")
  const [clip, setClip] = useState<File>()
  const [clipOnly, setClipOnly] = useState(false)
  const [pending, setPending] = useState(false)
  const [stage, setStage] = useState("Analyzing…")
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!apiKey.trim() || request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError("")
    try {
      setStage("Analyzing…")
      const analysis = await analyzeVideo({ key: apiKey.trim(), title: item.title, youtubeUrl, captions, clip, clipOnly, onStage: setStage, language, signal: controller.signal })
      if (!controller.signal.aborted) onSave(item.id, analysis)
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem instanceof TypeError ? "Could not reach Gemini. Check your connection and try again." : problem instanceof Error ? problem.message : "Could not analyze this video.")
    } finally {
      request.current = null
      setPending(false)
    }
  }

  return <details className="analysis-panel">
    <summary><Sparkles aria-hidden="true" /><span>AI video analysis</span><small>{item.analysis ? "Summary saved" : "Tutorial notes & chapters"}</small></summary>
    <div className="analysis-content">
      <form className="analysis-form" onSubmit={submit}>
        <p>{youtubeUrl ? "Analyze the current video from its public YouTube link. If Gemini can't access it, add captions or a video file." : "Gemini can't read this playback URL directly. Select the video file or add captions to analyze this playlist entry."}</p>
        <div className="analysis-fields">
          <label>Gemini API key<input type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={event => onKeyChange(event.target.value)} required /></label>
          <label>Summary language<select value={language} onChange={event => setLanguage(event.target.value)}><option>English</option><option>Bangla</option><option>the original language of the tutorial</option></select></label>
        </div>
        <p className="analysis-help">Your key stays in this tab until you reload. Selecting Analyze sends the chosen video, clip, or captions directly to Google Gemini. Usage counts toward your Gemini quota. <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Get a Gemini key</a></p>
        <label>Captions or transcript <textarea value={captions} maxLength={MAX_CAPTIONS} rows={4} placeholder="Paste transcript text, SRT, or WebVTT…" onChange={event => setCaptions(event.target.value)} /></label>
        <div className="analysis-files">
          <label><FileText /> Load captions <input type="file" accept=".vtt,.srt,.txt,text/plain,text/vtt" onChange={async event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ""
            if (!file) return
            if (file.size > MAX_CAPTIONS * 4) { setError("The caption file is too large."); return }
            try {
              const text = await file.text()
              if (text.length > MAX_CAPTIONS) { setError("Use a caption file shorter than 250,000 characters."); return }
              setCaptions(text)
              setError("")
            } catch { setError("The caption file could not be read.") }
          }} /></label>
          <label>Video file (up to 512 MiB)<input type="file" accept="video/*" onChange={event => {
            const file = event.currentTarget.files?.[0]
            if (file && (file.size > MAX_VIDEO_BYTES || !file.type.startsWith("video/"))) {
              setError("Choose a video file up to 512 MiB.")
              event.currentTarget.value = ""
              setClip(undefined)
              return
            }
            setClip(file)
            setError("")
          }} /></label>
        </div>
        {clip && <label className="analysis-clip-option"><input type="checkbox" checked={clipOnly} onChange={event => setClipOnly(event.target.checked)} /> This file is an excerpt</label>}
        <div className="analysis-actions">
          <button type="submit" className="primary-button" disabled={pending || !apiKey.trim() || (!youtubeUrl && !captions.trim() && !clip)}><Sparkles /> {pending ? stage : "Analyze with Gemini"}</button>
          {pending && <button type="button" className="drawer-button" onClick={() => request.current?.abort()}>Cancel</button>}
          <span>{clip ? "Source: selected video file" : captions.trim() ? "Source: captions" : youtubeUrl ? "Source: current YouTube video" : "Choose a source"}</span>
        </div>
        {error && <p role="alert" className="analysis-error">{error}</p>}
      </form>
      {item.analysis && <article className="analysis-result">
        <h3>Saved analysis</h3>
        <p>{evidenceLabels[item.analysis.basis]}</p>
        <div className="analysis-text">{item.analysis.text.split(/(\[\d{1,3}:\d{2}(?::\d{2})?\])/).map((part, index) => {
          const timestamp = /^\[([\d:]+)\]$/.exec(part)?.[1]
          const seconds = timestamp?.split(":").reduce((total, number) => total * 60 + Number(number), 0)
          if (item.analysis?.basis !== "clip" && timestamp && seconds !== undefined && seconds <= duration && duration > 0) {
            return <button key={index} className="analysis-timestamp" type="button" onClick={() => onSeek(seconds)}><Clock3 />{timestamp}</button>
          }
          return <Fragment key={index}>{part}</Fragment>
        })}</div>
      </article>}
    </div>
  </details>
}
