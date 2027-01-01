import * as DropdownMenu from "@radix-ui/react-dropdown-menu"
import * as Slider from "@radix-ui/react-slider"
import * as Tooltip from "@radix-ui/react-tooltip"
import Hls from "hls.js"
import {
  Captions, Check, ChevronDown, Download, FastForward, Gauge, Link2, ListVideo, Maximize,
  Minimize, MoreHorizontal, Pause, PictureInPicture, Play, Plus, Rewind,
  RotateCcw, RotateCw, Volume1, Volume2, VolumeX, X,
} from "lucide-react"
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { PlaylistDrawer, type PlaylistFolder, type PlaylistItem, type SourceKind } from "./PlaylistDrawer"
import { AnalysisPanel } from "./AnalysisPanel"
import { StudyPanel } from "./StudyPanel"
import { applyMediaCaptions, applyYoutubeCaptions, captionTracksForMedia, type CaptionTrack, languagesMatch, loadYoutubeCaptionModules, pickCaptionTrack, readYoutubeCaptionTracks, sameCaptionTracks, unloadYoutubeCaptionModules, youtubeCaptionLanguage } from "./captions"
import { bundledSeenFrom, mergeBundledLibrary, restoreBundledLibrary, type BundledSeen } from "./bundled-library"
import { classResourceFor } from "./class-resources"
import { downloadLibrary, readLibraryBackup } from "./library-backup"
import { removeFolder } from "./playlist-folders"
import { canonicalYouTubeUrl, expiredStreamMessage, googleHlsDownloadPath, googleHlsPath, googleVideoItag, isCanonicalVideoId, isEphemeralGoogleStream, isExpiredGoogleVideoUrl, isGoogleVideoHost, isYouTubeVideoOnly, normalizeSourceItem, parseSourceUrl, sourceKind, youtubeEmbedUrl, youtubePlaybackUrl, youtubeStartSeconds, youtubeVideoId, fabricatedStreamVideoId } from "./source-url"
import { durationDisplay, durationToggleLabel, formatFinishEta, formatTime, nextDurationMode, type DurationMode } from "./playback-time"

type YoutubePlayer = {
  playVideo: () => void; pauseVideo: () => void; seekTo: (time: number, allow: boolean) => void
  getCurrentTime: () => number; getDuration: () => number; getPlayerState: () => number
  setPlaybackRate: (rate: number) => void; setVolume: (volume: number) => void; mute: () => void
  unMute: () => void; isMuted: () => boolean; destroy: () => void
  loadModule: (module: string) => void; unloadModule: (module: string) => void
  getOption: (module: string, option: string) => unknown
  setOption: (module: string, option: string, value: unknown) => void
}

declare global { interface Window { YT?: { Player: new (node: HTMLElement, options: object) => YoutubePlayer }; onYouTubeIframeAPIReady?: () => void } }

const STORAGE = "arc-player-state-v2"
const LEGACY_STORAGE = "arc-player-state-v1"
const DURATION_MODE_STORAGE = "arc-player-duration-mode"
const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8, 10]
const sample = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
const expiredMessage = expiredStreamMessage

function readPlayerState() {
  try {
    const raw = localStorage.getItem(STORAGE) ?? localStorage.getItem(LEGACY_STORAGE)
    if (raw == null) return null
    const value: unknown = JSON.parse(raw)
    return value && typeof value === "object" && !Array.isArray(value) ? value as {
      playlist?: PlaylistItem[]; folders?: PlaylistFolder[]; activeId?: string | null
      progress?: Record<string, number>; volume?: number; rate?: number; captionsOn?: boolean
      captionsLanguage?: unknown; bundledSeen?: unknown
    } : null
  } catch { return null }
}

function usesGoogleRelay(url: string) {
  return isGoogleVideoHost(new URL(url).hostname)
    && ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
}

function kindOf(url: string): SourceKind {
  return sourceKind(url)
}

function readDurationMode(): DurationMode {
  try { return localStorage.getItem(DURATION_MODE_STORAGE) === "remaining" ? "remaining" : "total" }
  catch { return "total" }
}

function sourceTitle(url: string, index: number) {
  if (kindOf(url) === "youtube") return `YouTube video ${index + 1}`
  try { return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || `Untitled stream ${index + 1}`) }
  catch { return `Untitled stream ${index + 1}` }
}

function withYouTubeLink(item: PlaylistItem, link: string): PlaylistItem | null {
  const playback = youtubePlaybackUrl(link)
  const id = playback ? youtubeVideoId(playback) : null
  if (!playback || !id) return null
  const currentIsStream = item.kind !== "youtube"
  return {
    ...item,
    url: playback,
    kind: "youtube",
    sourceVideoId: id,
    originalHlsUrl: currentIsStream && item.kind === "hls" ? item.url : item.originalHlsUrl,
    originalMediaUrl: currentIsStream && item.kind === "native" ? item.url : item.originalMediaUrl,
  }
}

function playsOnYouTube(item: { url: string } | null | undefined) {
  return Boolean(item && youtubeVideoId(item.url))
}

function googleHostOf(url: string) {
  try { return isGoogleVideoHost(new URL(url).hostname) } catch { return false }
}

function studyVideoId(item: PlaylistItem) {
  const fromUrl = youtubeVideoId(item.url)
  if (fromUrl) return fromUrl
  const saved = item.sourceVideoId
  if (!saved || !isCanonicalVideoId(saved)) return null
  const original = item.originalHlsUrl ?? item.originalMediaUrl
  if (original && fabricatedStreamVideoId(original) === saved) return null
  return saved
}

function IconButton({ label, onClick, children, disabled = false, active = false, portal }: { label: string; onClick?: () => void; children: React.ReactNode; disabled?: boolean; active?: boolean; portal?: HTMLElement | null }) {
  return <Tooltip.Root><Tooltip.Trigger asChild><button className={`icon-button ${active ? "active" : ""}`} aria-label={label} onClick={onClick} disabled={disabled}>{children}</button></Tooltip.Trigger><Tooltip.Portal container={portal}><Tooltip.Content className="tooltip" sideOffset={8}>{label}<Tooltip.Arrow className="tooltip-arrow" /></Tooltip.Content></Tooltip.Portal></Tooltip.Root>
}

export function App() {
  const videoRef = useRef<HTMLVideoElement>(null), stageRef = useRef<HTMLDivElement>(null), ytNodeRef = useRef<HTMLDivElement>(null)
  const hlsRef = useRef<Hls | null>(null), ytRef = useRef<YoutubePlayer | null>(null)
  const saved = useMemo(readPlayerState, [])
  const seeded = useMemo(() => mergeBundledLibrary(saved), [saved])
  const progress = useRef<Record<string, number>>(seeded.progress)
  const bundledSeen = useRef<BundledSeen>(seeded.bundledSeen)
  const migrations = useRef<string[]>(seeded.migrations)
  const dirtyProgress = useRef(new Set<string>())
  const receivedLibrary = useRef(false)
  const [analysisKey, setAnalysisKey] = useState("")
  const [youtubeReplacement, setYoutubeReplacement] = useState("")
  const [replacementError, setReplacementError] = useState("")
  const [storageError, setStorageError] = useState(false)
  const [playlist, setPlaylist] = useState<PlaylistItem[]>(() => seeded.playlist.map(item => normalizeSourceItem(item)))
  const [folders, setFolders] = useState<PlaylistFolder[]>(seeded.folders)
  const [destinationId, setDestinationId] = useState<string>()
  const sourceInput = useRef<HTMLInputElement>(null)
  const destination = folders.find(folder => folder.id === destinationId)
  const [activeId, setActiveId] = useState<string | null>(seeded.activeId)
  const [input, setInput] = useState("")
  const [attachLink, setAttachLink] = useState("")
  const [playing, setPlaying] = useState(false), [time, setTime] = useState(0), [duration, setDuration] = useState(0)
  const [durationMode, setDurationMode] = useState<DurationMode>(readDurationMode)
  const [scrub, setScrub] = useState<number | null>(null)
  const [videoOnly, setVideoOnly] = useState(false)
  const [jumpTime, setJumpTime] = useState("")
  const [volume, setVolume] = useState(saved?.volume ?? 0.85), [muted, setMuted] = useState(false), [rate, setRate] = useState(saved?.rate || 1)
  const [captionsOn, setCaptionsOn] = useState(saved?.captionsOn === true)
  const [captionsLanguage, setCaptionsLanguage] = useState(typeof saved?.captionsLanguage === "string" ? saved.captionsLanguage : "")
  const [captionTracks, setCaptionTracks] = useState<CaptionTrack[]>([])
  const [captionsResolved, setCaptionsResolved] = useState(false)
  const [captionChoice, setCaptionChoice] = useState<string | null>(null)
  const captionsOnRef = useRef(captionsOn), captionsLanguageRef = useRef(captionsLanguage), captionChoiceRef = useRef(captionChoice), captionTracksRef = useRef(captionTracks)
  captionsOnRef.current = captionsOn
  captionsLanguageRef.current = captionsLanguage
  captionChoiceRef.current = captionChoice
  captionTracksRef.current = captionTracks
  const [soundBlocked, setSoundBlocked] = useState(false)
  const volumeRef = useRef(volume)
  const mutedRef = useRef(muted)
  volumeRef.current = volume
  mutedRef.current = muted
  const [drawer, setDrawer] = useState(false), [nativeFullscreen, setNativeFullscreen] = useState(false), [message, setMessage] = useState("Ready for a link")
  const [expanded, setExpanded] = useState(false)
  const fullscreen = nativeFullscreen || expanded
  const [controlsIdle, setControlsIdle] = useState(false)
  const controlsTimer = useRef<number | undefined>(undefined)
  const revealTap = useRef(false)
  const [seekFlash, setSeekFlash] = useState<"back" | "forward" | null>(null)
  const [seekTick, setSeekTick] = useState(0)
  const seekFlashTimer = useRef<number | undefined>(undefined)
  const active = playlist.find(x => x.id === activeId) || null
  const activeOnYouTube = playsOnYouTube(active)
  const activeResource = classResourceFor(active)
  const playbackKey = active ? `${active.id}\0${active.url}` : ""
  const [brokenKey, setBrokenKey] = useState<string | null>(null)
  const playbackBroken = Boolean(playbackKey && brokenKey === playbackKey)
  const captionSourceKey = active ? `${active.id}\0${active.url}` : ""
  const [captionSource, setCaptionSource] = useState(captionSourceKey)
  if (captionSource !== captionSourceKey) {
    setCaptionSource(captionSourceKey)
    setCaptionTracks([])
    setCaptionsResolved(false)
    setCaptionChoice(null)
  }
  const finiteDuration = Number.isFinite(duration) && duration > 0 ? duration : 0
  const playbackPosition = scrub ?? time
  const toggleDurationMode = () => {
    setDurationMode(current => {
      const next = nextDurationMode(current)
      try { localStorage.setItem(DURATION_MODE_STORAGE, next) } catch { /* Keep the in-memory choice. */ }
      return next
    })
  }
  const downloadableHls = active?.originalHlsUrl ?? (active?.kind === "hls" ? active.url : null)
  const downloadableMedia = active?.originalMediaUrl ?? (active?.kind === "native" ? active.url : null)
  const canDownload = Boolean(downloadableMedia || (downloadableHls && usesGoogleRelay(downloadableHls)))
  const isSignedGoogleStream = Boolean(active && !activeOnYouTube && googleHostOf(active.url))
  const signedGoogleVideoOnly = Boolean(active && !activeOnYouTube && isYouTubeVideoOnly(active.url))
  const videoOnlyItag = signedGoogleVideoOnly && active ? googleVideoItag(active.url) : null
  const sourceHasNoAudio = Boolean(active && !activeOnYouTube && (videoOnly || signedGoogleVideoOnly))
  const showExpiredStream = Boolean(active && isSignedGoogleStream && (playbackBroken || isExpiredGoogleVideoUrl(active.url)))
  const effectivelyMuted = muted || soundBlocked
  const originalIsVideoOnly = Boolean(active && (
    (active.originalMediaUrl && isYouTubeVideoOnly(active.originalMediaUrl))
    || (active.originalHlsUrl && isYouTubeVideoOnly(active.originalHlsUrl))
  ))
  const downloadLabel = !canDownload
    ? "Download unavailable for this source"
    : signedGoogleVideoOnly || originalIsVideoOnly
      ? "Download original stream (no audio)"
      : active?.originalHlsUrl || active?.originalMediaUrl
        ? "Download original stream (may be silent)"
        : "Download video"
  const controlPortal = fullscreen ? stageRef.current : undefined

  const wakeControls = useCallback(() => {
    window.clearTimeout(controlsTimer.current)
    setControlsIdle(false)
    if (fullscreen && playing) controlsTimer.current = window.setTimeout(() => setControlsIdle(true), 2500)
  }, [fullscreen, playing])

  useEffect(() => {
    wakeControls()
    return () => window.clearTimeout(controlsTimer.current)
  }, [wakeControls])

  const persist = useCallback((nextPlaylist = playlist, nextId = activeId, nextFolders = folders) => {
    try {
      const serialized = JSON.stringify({ playlist: nextPlaylist, folders: nextFolders, activeId: nextId, rate, volume, captionsOn, captionsLanguage, progress: progress.current, bundledSeen: bundledSeen.current, migrations: migrations.current })
      if (localStorage.getItem(STORAGE) !== serialized) localStorage.setItem(STORAGE, serialized)
      dirtyProgress.current.clear()
      setStorageError(false)
    } catch { setStorageError(true) }
  }, [playlist, folders, activeId, rate, volume, captionsOn, captionsLanguage])

  useEffect(() => {
    if (receivedLibrary.current) { receivedLibrary.current = false; return }
    persist()
  }, [persist])
  useEffect(() => {
    const flush = () => {
      if (!dirtyProgress.current.size) return
      try {
        const current = localStorage.getItem(STORAGE)
        if (!current) { persist(); return }
        const library = JSON.parse(current)
        const changed = Object.fromEntries([...dirtyProgress.current].map(id => [id, progress.current[id]]))
        library.progress = { ...library.progress, ...changed }
        const serialized = JSON.stringify(library)
        if (serialized !== current) localStorage.setItem(STORAGE, serialized)
        dirtyProgress.current.clear()
        setStorageError(false)
      } catch { setStorageError(true) }
    }
    const timer = window.setInterval(flush, 3000)
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || event.key !== STORAGE || !event.newValue) return
      try {
        const library = JSON.parse(event.newValue)
        const pending = Object.fromEntries([...dirtyProgress.current].map(id => [id, progress.current[id]]))
        progress.current = { ...library.progress, ...pending }
        const seen = bundledSeenFrom(library.bundledSeen)
        if (seen) bundledSeen.current = seen
        if (Array.isArray(library.migrations)) migrations.current = library.migrations.filter((entry: unknown): entry is string => typeof entry === "string")
        const previous = event.oldValue ? JSON.parse(event.oldValue) : {}
        const unchanged = ["playlist", "folders", "activeId", "rate", "volume", "captionsOn", "captionsLanguage", "migrations"].every(key => JSON.stringify(previous[key]) === JSON.stringify(library[key]))
        if (unchanged) return
        receivedLibrary.current = true
        setPlaylist((library.playlist as PlaylistItem[]).map(item => normalizeSourceItem(item)))
        setFolders(library.folders)
        setActiveId(library.activeId)
        setRate(library.rate)
        setVolume(library.volume)
        setCaptionsOn(library.captionsOn === true)
        setCaptionsLanguage(typeof library.captionsLanguage === "string" ? library.captionsLanguage : "")
      } catch { /* Ignore unreadable data. */ }
    }
    window.addEventListener("pagehide", flush)
    window.addEventListener("storage", onStorage)
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", flush); window.removeEventListener("storage", onStorage) }
  }, [persist])

  const recordTime = (id: string, seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return
    if (progress.current[id] !== seconds) dirtyProgress.current.add(id)
    progress.current[id] = seconds
    setTime(seconds)
  }

  useEffect(() => {
    hlsRef.current?.destroy(); hlsRef.current = null; ytRef.current?.destroy(); ytRef.current = null
    setPlaying(false); setTime(0); setDuration(0)
    setScrub(null); setVideoOnly(false); setJumpTime(""); setYoutubeReplacement(""); setReplacementError(""); setSoundBlocked(false)
    if (!active) return
    const onYouTube = playsOnYouTube(active)
    if (!onYouTube && isExpiredGoogleVideoUrl(active.url)) {
      setMessage(expiredMessage)
      setCaptionsResolved(true)
      return
    }
    const stored = progress.current[active.id]
    const storedAt = typeof stored === "number" && Number.isFinite(stored) && stored >= 0 ? stored : undefined
    const resumeAt = storedAt ?? (onYouTube ? youtubeStartSeconds(active.url) : 0)
    setTime(resumeAt)
    if (onYouTube) {
      const id = youtubeVideoId(active.url)
      if (!id) { setMessage("This YouTube URL is not valid"); setCaptionsResolved(true); return }
      const container = ytNodeRef.current
      if (!container) return
      let disposed = false
      let player: YoutubePlayer | null = null
      let discovered = false
      let probing = true
      setMessage("Loading YouTube video…")
      const applyAudible = (target: YoutubePlayer) => {
        const level = Math.round((volumeRef.current || 0) * 100)
        target.setVolume(level)
        if (mutedRef.current || level === 0) target.mute()
        else target.unMute()
      }
      const discoverCaptions = () => {
        if (disposed || discovered || !probing) return
        const current = ytRef.current
        if (!current) return
        loadYoutubeCaptionModules(current)
        const tracks = readYoutubeCaptionTracks(current)
        if (!tracks.length) return
        discovered = true
        probing = false
        captionTracksRef.current = tracks
        setCaptionTracks(existing => sameCaptionTracks(existing, tracks) ? existing : tracks)
        setCaptionsResolved(true)
        const chosen = pickCaptionTrack(tracks, captionsLanguageRef.current, captionChoiceRef.current)
        applyYoutubeCaptions(current, captionsOnRef.current, captionsOnRef.current ? chosen?.language ?? null : null)
      }
      const probe = window.setInterval(discoverCaptions, 400)
      const stopProbing = () => {
        probing = false
        if (!disposed && !discovered) {
          setCaptionsResolved(true)
          const current = ytRef.current
          if (current && !captionsOnRef.current) unloadYoutubeCaptionModules(current)
        }
      }
      const giveUp = window.setTimeout(() => { window.clearInterval(probe); stopProbing() }, 12000)
      let playbackTimer = 0
      const mount = () => {
        if (disposed || player || !window.YT?.Player) return
        const iframe = document.createElement("iframe")
        iframe.className = "youtube-embed"
        iframe.title = active.title.trim() || "YouTube video"
        iframe.allowFullscreen = true
        iframe.referrerPolicy = "strict-origin-when-cross-origin"
        iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        iframe.tabIndex = -1
        const embed = new URL(youtubeEmbedUrl(id, resumeAt, location.origin))
        embed.searchParams.set("cc_load_policy", captionsOnRef.current ? "1" : "0")
        if (captionsLanguageRef.current) embed.searchParams.set("cc_lang_pref", captionsLanguageRef.current)
        iframe.src = embed.toString()
        container.append(iframe)
        const lockIframe = () => { container.querySelectorAll("iframe").forEach(frame => { frame.tabIndex = -1 }) }
        player = new window.YT.Player(iframe, {
          events: {
            onReady: ({ target }: { target: YoutubePlayer }) => {
              if (disposed) return
              lockIframe()
              ytRef.current = target
              applyAudible(target)
              if (resumeAt > 0 && Math.abs((target.getCurrentTime() || 0) - resumeAt) > 1) target.seekTo(resumeAt, true)
              setDuration(target.getDuration() || 0)
              setMessage(active.originalHlsUrl || active.originalMediaUrl ? "Playing from the original YouTube source" : "YouTube ready")
              discoverCaptions()
            },
            onApiChange: () => discoverCaptions(),
            onStateChange: ({ data, target }: { data: number; target: YoutubePlayer }) => {
              if (disposed) return
              lockIframe()
              setPlaying(data === 1)
              const forced = data === 1 && Boolean(target.isMuted()) && !mutedRef.current && volumeRef.current > 0
              setSoundBlocked(forced)
              if (forced) setMessage("The browser started this video muted. Use Unmute for sound.")
              if (data !== 1 || discovered) return
              probing = true
              discoverCaptions()
              window.clearTimeout(playbackTimer)
              playbackTimer = window.setTimeout(() => { window.clearInterval(probe); stopProbing() }, 8000)
            },
            onError: () => { if (!disposed) setMessage("This video could not play in the embed. Use Watch on YouTube below.") },
          },
        })
        lockIframe()
      }
      if (window.YT?.Player) mount(); else {
        window.onYouTubeIframeAPIReady = mount
        if (!document.querySelector("script[src*='youtube.com/iframe_api']")) { const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s) }
      }
      return () => {
        disposed = true
        window.clearInterval(probe)
        window.clearTimeout(giveUp)
        window.clearTimeout(playbackTimer)
        if (window.onYouTubeIframeAPIReady === mount) delete window.onYouTubeIframeAPIReady
        if (ytRef.current === player) ytRef.current = null
        player?.destroy()
        container.replaceChildren()
      }
    }
    const video = videoRef.current; if (!video) return
    let disposed = false
    let publishing = false
    let queuedResolve: boolean | null = null
    const publishMedia = (resolve: boolean) => {
      if (disposed) return
      if (publishing) { queuedResolve = Boolean(queuedResolve || resolve); return }
      publishing = true
      const current = videoRef.current
      if (current) {
        const tracks = captionTracksForMedia(hlsRef.current, current)
        if (resolve || tracks.length) setCaptionsResolved(true)
        captionTracksRef.current = tracks
        setCaptionTracks(existing => sameCaptionTracks(existing, tracks) ? existing : tracks)
        const chosen = pickCaptionTrack(tracks, captionsLanguageRef.current, captionChoiceRef.current)
        applyMediaCaptions(current, hlsRef.current, tracks, captionsOnRef.current, captionsOnRef.current ? chosen : null)
      }
      publishing = false
      if (queuedResolve !== null) {
        const next = queuedResolve
        queuedResolve = null
        publishMedia(next)
      }
    }
    const onTextTrack = () => publishMedia(false)
    video.textTracks.addEventListener("addtrack", onTextTrack)
    video.textTracks.addEventListener("removetrack", onTextTrack)
    const playbackUrl = active.kind === "hls" && usesGoogleRelay(active.url) ? googleHlsPath(active.url) : active.url
    let resolveTimer = 0
    const release = () => {
      disposed = true
      window.clearTimeout(resolveTimer)
      video.textTracks.removeEventListener("addtrack", onTextTrack)
      video.textTracks.removeEventListener("removetrack", onTextTrack)
    }
    if (active.kind === "hls" && Hls.isSupported()) {
      const language = captionsLanguageRef.current
      const hls = new Hls({
        enableWorker: true,
        startPosition: resumeAt || -1,
        ...(language ? { subtitlePreference: { lang: language } } : {}),
      })
      hlsRef.current = hls
      hls.subtitleDisplay = captionsOnRef.current
      hls.loadSource(playbackUrl)
      hls.attachMedia(video)
      hls.on(Hls.Events.BUFFER_CODECS, (_, tracks) => {
        setVideoOnly(Boolean(tracks.video && !tracks.audio && !tracks.audiovideo && hls.audioTracks.length === 0))
      })
      hls.on(Hls.Events.MANIFEST_PARSED, () => setMessage(isYouTubeVideoOnly(active.url) ? "Video-only YouTube stream. Paste the watch link below for sound." : "HLS stream ready"))
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => publishMedia(true))
      hls.on(Hls.Events.SUBTITLE_TRACKS_CLEARED, () => publishMedia(true))
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return
        if (googleHostOf(active.url)) {
          hls.destroy()
          if (hlsRef.current === hls) hlsRef.current = null
          setBrokenKey(`${active.id}\0${active.url}`)
          setMessage(expiredMessage)
          return
        }
        if (data.response?.code === 401 || data.response?.code === 403) {
          setMessage("The stream server denied access. Try a fresh stream link or the original video page URL.")
        } else {
          setMessage(`Could not load this HLS stream (${data.details}). Check the link and whether the host allows browser playback.`)
        }
      })
      resolveTimer = window.setTimeout(() => publishMedia(true), 1200)
    } else {
      if (isYouTubeVideoOnly(active.url)) setMessage("Video-only YouTube stream. Paste the watch link below for sound.")
      video.src = playbackUrl
      video.load()
      video.addEventListener("loadedmetadata", onTextTrack)
      resolveTimer = window.setTimeout(() => publishMedia(true), 800)
      return () => { video.removeEventListener("loadedmetadata", onTextTrack); release() }
    }
    return release
  }, [active?.id, active?.url])

  useEffect(() => {
    if (!active) return
    const chosen = pickCaptionTrack(captionTracks, captionsLanguage, captionChoice)
    if (activeOnYouTube) {
      const player = ytRef.current
      if (!player || !captionTracks.length) return
      let cancelled = false
      const sync = () => {
        if (cancelled || ytRef.current !== player) return true
        const enabled = captionsOnRef.current
        const language = enabled ? pickCaptionTrack(captionTracksRef.current, captionsLanguageRef.current, captionChoiceRef.current)?.language ?? null : null
        applyYoutubeCaptions(player, enabled, language)
        if (!enabled) return !youtubeCaptionLanguage(player)
        return Boolean(language && languagesMatch(youtubeCaptionLanguage(player), language))
      }
      if (sync()) return
      const timer = window.setInterval(() => { if (sync()) window.clearInterval(timer) }, 350)
      const stop = window.setTimeout(() => window.clearInterval(timer), 6000)
      return () => { cancelled = true; window.clearInterval(timer); window.clearTimeout(stop) }
    }
    const video = videoRef.current
    if (!video) return
    applyMediaCaptions(video, hlsRef.current, captionTracks, captionsOn, captionsOn ? chosen : null)
    const frame = window.requestAnimationFrame(() => {
      if (videoRef.current !== video) return
      const next = pickCaptionTrack(captionTracksRef.current, captionsLanguageRef.current, captionChoiceRef.current)
      applyMediaCaptions(video, hlsRef.current, captionTracksRef.current, captionsOnRef.current, captionsOnRef.current ? next : null)
    })
    return () => cancelAnimationFrame(frame)
  }, [active?.id, active?.kind, captionsOn, captionsLanguage, captionChoice, captionTracks])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!active || !playsOnYouTube(active) || !ytRef.current) return
      const pos = ytRef.current.getCurrentTime()
      const state = ytRef.current.getPlayerState()
      if ((state === 1 || state === 2) && pos > 0) recordTime(active.id, pos)
      setDuration(ytRef.current.getDuration() || 0)
      if (state === 1) {
        const forced = ytRef.current.isMuted() && !mutedRef.current && volumeRef.current > 0
        setSoundBlocked(forced)
        if (forced) setMessage("The browser started this video muted. Use Unmute for sound.")
      }
    }, 500)
    return () => clearInterval(timer)
  }, [active?.id])

  const addSource = (event: FormEvent) => {
    event.preventDefault()
    if (!input.trim()) return
    const url = parseSourceUrl(input)
    if (!url) { setMessage("Paste a complete HTTP or HTTPS video link."); return }
    const rawTitle = sourceTitle(url, playlist.length)
    let item: PlaylistItem = normalizeSourceItem({ id: crypto.randomUUID(), url, title: rawTitle, kind: kindOf(url), addedAt: Date.now(), folderId: destination?.id })
    let attachNote = ""
    if (isEphemeralGoogleStream(url) && attachLink.trim()) {
      const linked = withYouTubeLink(item, attachLink)
      if (linked) item = { ...linked, title: rawTitle === item.title ? sourceTitle(linked.url, playlist.length) : item.title }
      else attachNote = " The YouTube link wasn't recognized, so only the stream was added."
    } else if (item.kind === "youtube" && item.title === rawTitle) {
      item = { ...item, title: sourceTitle(item.url, playlist.length) }
    }
    if (isExpiredGoogleVideoUrl(item.url)) { setMessage(expiredMessage); return }
    if (item.kind === "youtube" && typeof progress.current[item.id] !== "number") {
      const start = youtubeStartSeconds(item.url)
      if (start > 0) progress.current[item.id] = start
    }
    const next = [...playlist, item]; setPlaylist(next); setActiveId(item.id); setInput(""); setAttachLink(""); setDestinationId(undefined); persist(next, item.id); setMessage(`${item.kind === "youtube" ? "YOUTUBE" : item.kind.toUpperCase()} source added.${attachNote}`)
  }

  const replaceWithYouTube = (event: FormEvent) => {
    event.preventDefault()
    if (!active || activeOnYouTube) return
    const linked = withYouTubeLink(active, youtubeReplacement)
    if (!linked) { setReplacementError("Paste the original YouTube watch or share link."); return }
    const start = youtubeStartSeconds(linked.url)
    if (start > 0 && !(progress.current[active.id] > 0)) progress.current[active.id] = start
    setPlaylist(current => current.map(item => item.id === active.id ? linked : item))
    setMessage("Switched to the YouTube video. Sound comes from the official player.")
  }

  const togglePlay = () => {
    if (!active) return
    if (!playing && isExpiredGoogleVideoUrl(active.url)) { setMessage(expiredMessage); return }
    if (activeOnYouTube) {
      const player = ytRef.current
      if (playing) player?.pauseVideo()
      else {
        if (!mutedRef.current && volumeRef.current > 0) {
          player?.unMute()
          player?.setVolume(Math.round(volumeRef.current * 100))
        }
        player?.playVideo()
      }
    }
    else { const v = videoRef.current; if (!v) return; playing ? v.pause() : v.play().catch(() => setMessage("Playback was blocked by the browser")) }
  }
  const seek = (delta: number) => {
    if (!active) return; const target = Math.max(0, Math.min(duration || Infinity, time + delta))
    activeOnYouTube ? ytRef.current?.seekTo(target, true) : videoRef.current && (videoRef.current.currentTime = target)
    recordTime(active.id, target)
    setSeekFlash(delta < 0 ? "back" : "forward")
    setSeekTick(tick => tick + 1)
    window.clearTimeout(seekFlashTimer.current)
    seekFlashTimer.current = window.setTimeout(() => setSeekFlash(null), 450)
  }
  const focusStage = (event: { preventDefault: () => void }) => {
    event.preventDefault()
    stageRef.current?.focus({ preventScroll: true })
  }
  const seekTo = (target: number) => {
    if (!active) return
    if (activeOnYouTube) ytRef.current?.seekTo(target, true)
    else if (videoRef.current) videoRef.current.currentTime = target
    recordTime(active.id, target)
  }

  const restoreCourseVideos = () => {
    const restored = restoreBundledLibrary({
      playlist, folders, activeId, bundledSeen: bundledSeen.current, progress: progress.current, migrations: migrations.current,
    })
    const added = restored.playlist.filter(item => !playlist.some(entry => entry.id === item.id || (youtubeVideoId(entry.url) && youtubeVideoId(entry.url) === youtubeVideoId(item.url)))).length
    bundledSeen.current = restored.bundledSeen
    migrations.current = restored.migrations
    progress.current = restored.progress
    setPlaylist(restored.playlist)
    setFolders(restored.folders)
    if (restored.activeId !== activeId) setActiveId(restored.activeId)
    persist(restored.playlist, restored.activeId, restored.folders)
    return added > 0 ? `Restored ${added} course ${added === 1 ? "video" : "videos"}.` : "All course videos are already in the library."
  }

  const importLibrary = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) throw new Error("The backup is larger than 10 MiB.")
    const backup = readLibraryBackup(await file.text())
    setFolders(current => [...current, ...backup.folders.filter(folder => !current.some(entry => entry.id === folder.id))])
    setPlaylist(current => [...current, ...backup.playlist.filter(item => !current.some(entry => entry.id === item.id)).map(item => normalizeSourceItem(item))])
    progress.current = { ...backup.progress, ...progress.current }
    setActiveId(current => current ?? backup.activeId ?? backup.playlist[0]?.id ?? null)
    return "Backup imported. Existing entries were kept."
  }
  const changeRate = (next: number) => { setRate(next); if (playsOnYouTube(active)) ytRef.current?.setPlaybackRate(next); else if (videoRef.current) videoRef.current.playbackRate = next }
  const changeVolume = (next: number) => {
    setVolume(next); setMuted(next === 0)
    if (next > 0) setSoundBlocked(false)
    if (playsOnYouTube(active)) {
      ytRef.current?.setVolume(next * 100)
      if (next > 0) ytRef.current?.unMute()
      else ytRef.current?.mute()
    } else if (videoRef.current) {
      videoRef.current.volume = next
      videoRef.current.muted = next === 0
    }
  }
  const unmutePlayback = () => {
    const level = volume > 0 ? volume : 0.85
    if (volume === 0) setVolume(level)
    setMuted(false)
    setSoundBlocked(false)
    if (playsOnYouTube(active)) {
      ytRef.current?.unMute()
      ytRef.current?.setVolume(Math.round(level * 100))
      if (!playing) ytRef.current?.playVideo()
    } else if (videoRef.current) {
      videoRef.current.muted = false
      videoRef.current.volume = level
    }
    setMessage(playsOnYouTube(active) ? "YouTube ready" : "Video ready")
  }
  const toggleMute = () => {
    const next = !effectivelyMuted
    setMuted(next)
    setSoundBlocked(false)
    if (playsOnYouTube(active)) {
      if (next) ytRef.current?.mute()
      else {
        ytRef.current?.unMute()
        ytRef.current?.setVolume(Math.round((volume || 0.85) * 100))
      }
    } else if (videoRef.current) videoRef.current.muted = next
  }
  const captionsUnavailable = captionsResolved && captionTracks.length === 0
  const captionsActive = captionsOn && !captionsUnavailable
  const captionsLabel = captionsUnavailable ? "No subtitles available" : captionsActive ? "Turn off subtitles" : "Turn on subtitles"
  const preferredCaption = pickCaptionTrack(captionTracks, captionsLanguage, captionChoice)
  const toggleCaptions = () => {
    if (captionsUnavailable) return
    const next = !captionsOn
    setCaptionsOn(next)
    if (!next || captionsLanguage || !captionTracks.length) return
    const picked = pickCaptionTrack(captionTracks, "", null)
    if (picked?.language) setCaptionsLanguage(picked.language)
    if (picked) setCaptionChoice(picked.id)
  }
  const selectCaption = (track: CaptionTrack) => {
    setCaptionChoice(track.id)
    if (track.language) setCaptionsLanguage(track.language)
    setCaptionsOn(true)
  }
  const toggleFullscreen = async () => {
    if (expanded) { setExpanded(false); return }
    if (document.fullscreenElement === stageRef.current) { await document.exitFullscreen(); return }
    try {
      if (!stageRef.current?.requestFullscreen) { setExpanded(true); return }
      await stageRef.current.requestFullscreen()
    } catch {
      setExpanded(true)
    }
  }
  const togglePip = async () => { const v = videoRef.current; if (!v || playsOnYouTube(active)) return; if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await v.requestPictureInPicture() }
  const download = () => {
    if (!active || !canDownload) return
    const original = downloadableHls ?? downloadableMedia
    if (!original) return
    if (isExpiredGoogleVideoUrl(original)) { setMessage(expiredMessage); return }
    const link = document.createElement("a")
    link.href = downloadableHls ? googleHlsDownloadPath(original) : original
    link.download = downloadableHls ? "arc-video.mp4" : active.title
    link.target = "_blank"
    link.rel = "noopener noreferrer"
    link.click()
  }
  const jumpToTime = (event: FormEvent) => {
    event.preventDefault()
    const value = jumpTime.trim()
    if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(value)) {
      setMessage("Enter a time such as 1:23.5 or 83.5 seconds without the unit.")
      return
    }
    const target = value.split(":").reduce((total, part) => total * 60 + Number(part), 0)
    if (!Number.isFinite(target) || target > finiteDuration) {
      setMessage("That time is beyond the end of the video.")
      return
    }
    seekTo(target)
    setJumpTime("")
  }
  const removeItem = (id: string) => { const next = playlist.filter(x => x.id !== id); setPlaylist(next); if (activeId === id) setActiveId(next[0]?.id || null); persist(next, activeId === id ? next[0]?.id || null : activeId) }

  useEffect(() => {
    const onFull = () => setNativeFullscreen(document.fullscreenElement === stageRef.current)
    const onKey = (e: KeyboardEvent) => {
      if (drawer) return
      if (fullscreen) wakeControls()
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest("input, textarea, select, [role=slider], [role=menu], [contenteditable=true]")) return
      if (expanded && e.key === "Escape") { setExpanded(false); return }
      const key = e.key.toLowerCase()
      if (e.code === "Space" && target?.closest("button")) return
      if (e.code === "Space" || key === "k") { e.preventDefault(); togglePlay() }
      else if (e.key === "ArrowLeft" || key === "j") { e.preventDefault(); seek(-5) }
      else if (e.key === "ArrowRight" || key === "l") { e.preventDefault(); seek(5) }
      else if (key === "f") { e.preventDefault(); toggleFullscreen() }
      else if (key === "m") { e.preventDefault(); toggleMute() }
      else if (key === "c" && !e.repeat) { e.preventDefault(); toggleCaptions() }
    }
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (target instanceof HTMLIFrameElement && stageRef.current?.contains(target)) stageRef.current.focus({ preventScroll: true })
    }
    document.addEventListener("fullscreenchange", onFull)
    window.addEventListener("keydown", onKey)
    document.addEventListener("focusin", onFocusIn)
    return () => {
      document.removeEventListener("fullscreenchange", onFull)
      window.removeEventListener("keydown", onKey)
      document.removeEventListener("focusin", onFocusIn)
    }
  })

  return <Tooltip.Provider delayDuration={350}>
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark"><Play fill="currentColor" /></div><div><strong>ARC</strong><span>SMART PLAYER</span></div></div>
        <form className="source-form" onSubmit={addSource}>
          <Link2 className="source-link-icon" aria-hidden="true" />
          <input ref={sourceInput} aria-label="Video URL" placeholder={destination ? `Add to ${destination.name}…` : "Paste a video, HLS, or YouTube URL…"} value={input} onChange={e => setInput(e.target.value)} />
          {destination && <button className="icon-button destination-cancel" type="button" aria-label={`Cancel adding to ${destination.name}`} title={`Adding to ${destination.name}`} onClick={() => setDestinationId(undefined)}><X /></button>}
          <button className="primary-button" type="submit"><Plus />Add source</button>
        </form>
        <button className="playlist-button" aria-label="Playlist" aria-haspopup="dialog" onClick={() => setDrawer(true)}><ListVideo /><span>Playlist</span>{playlist.length > 0 && <b>{playlist.length}</b>}</button>
      </header>
      {isEphemeralGoogleStream(input) && <form className="stream-notice" role="status" onSubmit={addSource}>
        <p>এটা সাময়িক স্ট্রিম লিঙ্ক — একটা নেটওয়ার্কে বাঁধা, কয়েক ঘণ্টায় মেয়াদ শেষ। This is a temporary, IP-bound stream link. It expires in a few hours and the long id in the path is not a YouTube video id. Paste the YouTube link to play it from YouTube, or add the stream without one.</p>
        <label htmlFor="attach-youtube">YouTube link</label>
        <input id="attach-youtube" placeholder="https://www.youtube.com/watch?v=…" value={attachLink} onChange={event => setAttachLink(event.target.value)} />
        {attachLink.trim() && !youtubePlaybackUrl(attachLink) && <span role="alert">That isn't a YouTube link yet. You can still add the stream.</span>}
      </form>}

      <section className="workspace">
        {active && <h1 className="now-playing-title">{active.title.trim() || "Untitled video"}</h1>}
        <div className="stage-wrap">
          <div className="ambient" />
          <div ref={stageRef} tabIndex={-1} className={`video-stage ${active ? "has-source" : ""}`} data-expanded={expanded} data-controls-idle={controlsIdle}
            onPointerMove={event => { if (fullscreen && event.pointerType !== "touch") wakeControls() }}
            onPointerDownCapture={event => {
              revealTap.current = fullscreen && controlsIdle && event.pointerType === "touch"
              if (fullscreen) wakeControls()
            }}
            onClickCapture={event => {
              if (revealTap.current) { revealTap.current = false; event.stopPropagation() }
            }}>
            {!active && <div className="empty-state"><div className="empty-icon"><Play fill="currentColor" /></div><h1>Open a video</h1><p>Paste a YouTube link, an HLS stream, or a direct video URL.</p><button className="demo-button" onClick={() => { setInput(sample); sourceInput.current?.focus() }}>Try a demo stream</button></div>}
            {active && <div className="media-frame">
              {showExpiredStream ? <div className="stream-expired" role="status"><p>{expiredMessage}</p></div> : activeOnYouTube ? <div className="youtube-frame" ref={ytNodeRef} /> : <video key={active.id} ref={videoRef} playsInline tabIndex={-1}
                onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                onTimeUpdate={event => { if (event.currentTarget.readyState > 0) recordTime(active.id, event.currentTarget.currentTime) }}
                onDurationChange={event => setDuration(event.currentTarget.duration)}
                onLoadedMetadata={event => {
                  const video = event.currentTarget
                  const resumeAt = progress.current[active.id]
                  if (resumeAt && Number.isFinite(video.duration) && resumeAt < video.duration) video.currentTime = resumeAt
                  video.volume = volume
                  video.muted = muted
                  video.playbackRate = rate
                  setDuration(video.duration)
                  setMessage(isYouTubeVideoOnly(active.url) ? "Video-only YouTube stream. Paste the watch link below for sound." : "Video ready")
                }} onError={() => {
                  if (googleHostOf(active.url)) { setBrokenKey(`${active.id}\0${active.url}`); setMessage(expiredMessage); return }
                  setMessage(isYouTubeVideoOnly(active.url) ? "This video-only stream didn't load. Paste the YouTube watch link below to play it with sound." : "This source could not be loaded. It may be expired or blocked by CORS.")
                }} />}
              <div className="click-grid" onMouseDown={focusStage}>
                <button type="button" tabIndex={-1} aria-label="Go back 5 seconds" onClick={() => seek(-5)} />
                <button type="button" tabIndex={-1} aria-label={playing ? "Pause" : "Play"} onClick={togglePlay} />
                <button type="button" tabIndex={-1} aria-label="Go forward 5 seconds" onClick={() => seek(5)} />
              </div>
              {seekFlash && <div key={seekTick} className={`seek-flash ${seekFlash}`} aria-hidden="true"><div>{seekFlash === "back" ? <Rewind /> : <FastForward />}<span>5 SEC</span></div></div>}
            </div>}
            {active && !playing && !showExpiredStream && <button className="center-play" type="button" onMouseDown={focusStage} onClick={togglePlay} aria-label="Play"><Play fill="currentColor" /></button>}
            {playsOnYouTube(active) && soundBlocked && <button type="button" className="unmute-banner" onClick={unmutePlayback}><VolumeX />Unmute</button>}
            {active && <div className="controls">
              <div className="progress-row">
                <span>{formatTime(playbackPosition)}</span>
                <Slider.Root className="slider progress" min={0} max={finiteDuration || 1} step={0.1}
                  disabled={!finiteDuration} value={[Math.min(playbackPosition, finiteDuration)]}
                  onValueChange={([value]) => setScrub(value)}
                  onValueCommit={([value]) => { seekTo(value); setScrub(null) }}>
                  <Slider.Track className="slider-track"><Slider.Range className="slider-range" /></Slider.Track>
                  <Slider.Thumb className="slider-thumb" aria-label="Playback position" aria-valuetext={`${playbackPosition.toFixed(1)} seconds`} />
                </Slider.Root>
                <button type="button" className="duration-toggle" disabled={!finiteDuration} aria-label={durationToggleLabel(durationMode)} title={durationToggleLabel(durationMode)} onClick={toggleDurationMode}>{durationDisplay(durationMode, finiteDuration, playbackPosition)}</button>
              </div>
              <div className="control-row">
                <div className="control-group"><IconButton label="Back 5 seconds" onClick={() => seek(-5)}><span className="seek-icon"><RotateCcw /><span>5</span></span></IconButton><button className="play-button" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>{playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}</button><IconButton label="Forward 5 seconds" onClick={() => seek(5)}><span className="seek-icon"><RotateCw /><span>5</span></span></IconButton><div className="volume-control"><IconButton label={effectivelyMuted ? "Unmute" : "Mute"} onClick={toggleMute}>{effectivelyMuted || volume === 0 ? <VolumeX /> : volume < .5 ? <Volume1 /> : <Volume2 />}</IconButton><Slider.Root className="slider volume" min={0} max={1} step={0.01} value={[effectivelyMuted ? 0 : volume]} onValueChange={v => changeVolume(v[0])}><Slider.Track className="slider-track"><Slider.Range className="slider-range" /></Slider.Track><Slider.Thumb className="slider-thumb" aria-label="Volume" /></Slider.Root></div></div>
                <div className="control-group">
                  <div className="captions-control">
                    <Tooltip.Root>
                      <Tooltip.Trigger asChild>
                        <button type="button" className={`icon-button captions-toggle${captionsActive ? " active" : ""}`} aria-label={captionsLabel} aria-pressed={captionsActive} aria-keyshortcuts="c" aria-disabled={captionsUnavailable || undefined} onClick={toggleCaptions}><Captions /></button>
                      </Tooltip.Trigger>
                      <Tooltip.Portal container={controlPortal}><Tooltip.Content className="tooltip" sideOffset={8}>{captionsLabel}<Tooltip.Arrow className="tooltip-arrow" /></Tooltip.Content></Tooltip.Portal>
                    </Tooltip.Root>
                    {captionTracks.length > 1 && <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button type="button" className="icon-button captions-language" aria-label="Subtitle language"><ChevronDown /></button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal container={controlPortal}>
                        <DropdownMenu.Content className="menu captions-menu" side="top" sideOffset={8} align="end">
                          <DropdownMenu.Label>Subtitles</DropdownMenu.Label>
                          {captionTracks.map(track => <DropdownMenu.Item className="menu-item" key={track.id} onSelect={() => selectCaption(track)}>{track.label}{captionsActive && preferredCaption?.id === track.id && <Check />}</DropdownMenu.Item>)}
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>}
                  </div>
                  <DropdownMenu.Root><DropdownMenu.Trigger asChild><button className="rate-button" aria-label={`Playback speed ${rate} times`}><Gauge />{rate}×<ChevronDown /></button></DropdownMenu.Trigger><DropdownMenu.Portal container={controlPortal}><DropdownMenu.Content className="menu" sideOffset={8} align="end"><DropdownMenu.Label>Playback speed</DropdownMenu.Label>{RATES.map(r => <DropdownMenu.Item className="menu-item" key={r} onSelect={() => changeRate(r)}>{r}×{rate === r && <Check />}</DropdownMenu.Item>)}</DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
                  {fullscreen && finiteDuration > 0 && <span className="finish-eta" aria-live="polite">{formatFinishEta(finiteDuration, playbackPosition, rate)}</span>}
                  <IconButton label="Picture in picture" portal={controlPortal} onClick={togglePip} disabled={activeOnYouTube}><PictureInPicture /></IconButton>
                  <IconButton label={downloadLabel} portal={controlPortal} onClick={download} disabled={!canDownload}><Download /></IconButton>
                  <DropdownMenu.Root><DropdownMenu.Trigger className="icon-button options-trigger" aria-label="More options"><MoreHorizontal /></DropdownMenu.Trigger><DropdownMenu.Portal container={controlPortal}><DropdownMenu.Content className="menu options-menu" sideOffset={8} align="end"><DropdownMenu.Label>Player shortcuts</DropdownMenu.Label><div className="shortcut"><span>Play / pause</span><kbd>Space</kbd></div><div className="shortcut"><span>Seek 5 seconds</span><kbd>← →</kbd></div><div className="shortcut"><span>Fullscreen</span><kbd>F</kbd></div><div className="shortcut"><span>Mute</span><kbd>M</kbd></div><div className="shortcut"><span>Subtitles</span><kbd>C</kbd></div></DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
                  <IconButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} portal={controlPortal} onClick={toggleFullscreen}>{fullscreen ? <Minimize /> : <Maximize />}</IconButton>
                </div>
              </div>
            </div>}
          </div>
          {active && finiteDuration > 0 && !fullscreen && <p className="finish-eta" aria-live="polite">{formatFinishEta(finiteDuration, playbackPosition, rate)}</p>}
          {active && finiteDuration > 0 && <form className="jump-form" onSubmit={jumpToTime}>
            <label htmlFor="jump-time">Jump to time</label>
            <input id="jump-time" placeholder="1:23.5" value={jumpTime} onChange={event => setJumpTime(event.target.value)} />
            <button type="submit">Go</button>
          </form>}
          {signedGoogleVideoOnly && <p className="audio-notice prominent" role="status">This link is a video-only YouTube file{videoOnlyItag ? ` (itag ${videoOnlyItag})` : ""}, so playback has picture and no audio. The id in the link is a stream id, not a YouTube video id, and Arc can't turn it back into the original video. Paste the watch or share link to play it with sound. This entry keeps its folder, name, progress, and notes.</p>}
          {sourceHasNoAudio && !signedGoogleVideoOnly && <p className="audio-notice" role="status">This stream has no audio track. Use the original YouTube link or a stream that includes audio.</p>}
          {isSignedGoogleStream && <form className="jump-form youtube-alternative" onSubmit={replaceWithYouTube}>
            <label htmlFor="youtube-alternative">{signedGoogleVideoOnly ? "YouTube watch link" : "Original YouTube link"}</label>
            <input id="youtube-alternative" placeholder="Paste the YouTube watch link…" value={youtubeReplacement} onChange={event => { setYoutubeReplacement(event.target.value); setReplacementError("") }} />
            <button type="submit" disabled={!youtubeReplacement.trim()}>Use YouTube source</button>
            {replacementError && <span role="alert">{replacementError}</span>}
          </form>}
          {active && playsOnYouTube(active) && <p className="audio-notice"><a href={active.url} target="_blank" rel="noopener noreferrer">Watch on YouTube</a></p>}
          {activeResource && <p className="audio-notice"><a href={activeResource.url} target="_blank" rel="noopener noreferrer">{activeResource.title}</a></p>}
          <div className="statusbar"><div><span className={`status-dot ${active ? "live" : ""}`} />{message}</div>{active && <div className="source-meta"><span>{activeOnYouTube ? "YOUTUBE" : active.kind === "hls" ? "HLS STREAM" : "DIRECT MEDIA"}</span><span>•</span><span>{rate}× SPEED</span></div>}</div>
          {storageError && <p className="audio-notice" role="alert">The browser could not save the library. Export a backup from the playlist.</p>}
        </div>
        {active && <StudyPanel key={`study-${active.id}`} videoId={studyVideoId(active)} onSeek={seconds => { seekTo(seconds); stageRef.current?.scrollIntoView({ block: "nearest" }) }} onAttachYouTube={link => {
          const linked = withYouTubeLink(active, link)
          if (!linked) return "Paste a YouTube watch, share, shorts, or embed link."
          const start = youtubeStartSeconds(linked.url)
          if (start > 0 && !(progress.current[active.id] > 0)) progress.current[active.id] = start
          setPlaylist(current => current.map(item => item.id === active.id ? linked : item))
          setMessage("Using the YouTube video. You can make a summary now.")
          return null
        }} />}
        {active && <AnalysisPanel key={`analysis-${active.id}`} item={active} apiKey={analysisKey} onKeyChange={setAnalysisKey}
          youtubeUrl={activeOnYouTube ? canonicalYouTubeUrl(active.url) ?? undefined : undefined}
          duration={finiteDuration} onSeek={seconds => { seekTo(seconds); stageRef.current?.scrollIntoView({ block: "nearest" }) }}
          onSave={(id, analysis) => setPlaylist(current => current.map(item => item.id === id ? { ...item, analysis } : item))} />}
      </section>

      <PlaylistDrawer open={drawer} items={playlist} folders={folders} activeId={activeId} playing={playing}
        onClose={() => setDrawer(false)} onSelect={setActiveId}
        onAddTo={id => { setDestinationId(id); requestAnimationFrame(() => sourceInput.current?.focus()) }}
        onCreateFolder={(name, parentId) => {
          const id = crypto.randomUUID()
          setFolders(current => [...current, { id, name, parentId }])
          return id
        }}
        onRenameFolder={(id, name) => setFolders(current => current.map(folder => folder.id === id ? { ...folder, name } : folder))}
        onDeleteFolder={id => {
          const updated = removeFolder(folders, playlist, id)
          setFolders(updated.folders)
          setPlaylist(updated.items)
          if (destinationId === id) setDestinationId(undefined)
        }}
        onRenameVideo={(id, title) => setPlaylist(current => current.map(item => item.id === id ? { ...item, title } : item))}
        onMove={(id, folderId) => setPlaylist(current => current.map(item => item.id === id ? { ...item, folderId } : item))}
        onRemove={removeItem}
        onExport={() => downloadLibrary({ playlist, folders, activeId, progress: progress.current })}
        onImport={importLibrary}
        onRestore={restoreCourseVideos} />
    </main>
  </Tooltip.Provider>
}
