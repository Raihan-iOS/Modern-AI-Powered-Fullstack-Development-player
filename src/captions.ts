import type Hls from "hls.js"

export type CaptionTrack = {
  id: string
  language: string
  label: string
  source: "youtube" | "hls" | "text"
  hlsIndex?: number
  textIndex?: number
}

export type YoutubeCaptionPlayer = {
  loadModule?: (module: string) => void
  unloadModule?: (module: string) => void
  getOption?: (module: string, option: string) => unknown
  setOption?: (module: string, option: string, value: unknown) => void
}

const YOUTUBE_CAPTION_MODULES = ["captions", "cc"] as const

export function languagesMatch(preferred: string, candidate: string) {
  const left = preferred.trim().toLowerCase()
  const right = candidate.trim().toLowerCase()
  if (!left || !right) return false
  if (left === right) return true
  const leftBase = left.split("-")[0]
  const rightBase = right.split("-")[0]
  return leftBase.length > 1 && leftBase === rightBase
}

export function pickCaptionTrack(tracks: CaptionTrack[], language: string, choiceId?: string | null) {
  if (!tracks.length) return null
  if (choiceId) {
    const chosen = tracks.find(track => track.id === choiceId)
    if (chosen) return chosen
  }
  if (language) {
    const exact = tracks.find(track => track.language.toLowerCase() === language.toLowerCase())
    if (exact) return exact
    const base = tracks.find(track => languagesMatch(language, track.language))
    if (base) return base
  }
  return tracks[0]
}

export function sameCaptionTracks(left: CaptionTrack[], right: CaptionTrack[]) {
  return left.length === right.length && left.every((track, index) => {
    const other = right[index]
    return track.id === other.id && track.language === other.language && track.label === other.label
      && track.source === other.source && track.hlsIndex === other.hlsIndex && track.textIndex === other.textIndex
  })
}

type YoutubeTrackOption = {
  languageCode?: unknown
  languageName?: unknown
  displayName?: unknown
  name?: unknown
  kind?: unknown
}

function textValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : ""
}

export function tracksFromYoutubeList(value: unknown): CaptionTrack[] {
  if (!Array.isArray(value)) return []
  const byLanguage = new Map<string, CaptionTrack & { auto: boolean }>()
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue
    const option = entry as YoutubeTrackOption
    const language = textValue(option.languageCode)
    if (!language) continue
    const label = textValue(option.displayName) || textValue(option.languageName) || textValue(option.name) || language
    const auto = option.kind === "asr"
    const track = { id: `youtube:${language.toLowerCase()}`, language, label, source: "youtube" as const, auto }
    const current = byLanguage.get(track.id)
    if (!current || (current.auto && !auto)) byLanguage.set(track.id, track)
  }
  return [...byLanguage.values()].map(({ auto: _auto, ...track }) => track)
}

export function tracksFromHls(subtitles: readonly { name?: string; lang?: string }[] | null | undefined): CaptionTrack[] {
  return (subtitles ?? []).map((track, index) => {
    const language = track.lang?.trim() || ""
    const label = track.name?.trim() || language || `Subtitle ${index + 1}`
    return { id: `hls:${index}:${language}:${label}`, language, label, source: "hls" as const, hlsIndex: index }
  })
}

export function tracksFromTextTracks(list: TextTrackList): CaptionTrack[] {
  const tracks: CaptionTrack[] = []
  for (let index = 0; index < list.length; index += 1) {
    const track = list[index]
    if (!track || (track.kind !== "subtitles" && track.kind !== "captions")) continue
    const language = track.language?.trim() || ""
    const label = track.label?.trim() || language || `Subtitle ${tracks.length + 1}`
    tracks.push({ id: `text:${index}:${language}:${track.label || ""}`, language, label, source: "text", textIndex: index })
  }
  return tracks
}

export function captionTracksForMedia(hls: Hls | null, video: HTMLVideoElement | null) {
  const hlsTracks = tracksFromHls(hls?.subtitleTracks)
  if (hlsTracks.length) return hlsTracks
  return video ? tracksFromTextTracks(video.textTracks) : []
}

const liftedTracks = new WeakSet<TextTrack>()

function isDefaultBottomCue(cue: VTTCue) {
  if (cue.line === "auto") return true
  if (typeof cue.line !== "number") return false
  if (cue.snapToLines) return cue.line >= -1
  return cue.line >= 88
}

function liftCue(cue: TextTrackCue) {
  if (!(cue instanceof VTTCue) || !isDefaultBottomCue(cue)) return
  cue.snapToLines = false
  cue.line = 62
}

function liftTrack(track: TextTrack) {
  const cues = track.cues
  if (!cues) return
  for (let index = 0; index < cues.length; index += 1) liftCue(cues[index])
}

function watchCueLift(track: TextTrack) {
  liftTrack(track)
  if (liftedTracks.has(track)) return
  liftedTracks.add(track)
  track.addEventListener("cuechange", () => liftTrack(track))
}

function isCaptionKind(track: TextTrack) {
  return track.kind === "subtitles" || track.kind === "captions"
}

function textTrackForChoice(list: TextTrackList, chosen: CaptionTrack) {
  if (chosen.textIndex != null) {
    const direct = list[chosen.textIndex]
    if (direct && isCaptionKind(direct)) return direct
  }
  const matches: TextTrack[] = []
  for (let index = 0; index < list.length; index += 1) {
    const track = list[index]
    if (!isCaptionKind(track)) continue
    const languageMatches = Boolean(chosen.language && track.language && languagesMatch(chosen.language, track.language))
    const labelMatches = Boolean(chosen.label && track.label && track.label === chosen.label)
    if (languageMatches || labelMatches) matches.push(track)
  }
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) return matches.find(track => track.label === chosen.label) || matches[0]
  const captions = Array.from({ length: list.length }, (_, index) => list[index]).filter(isCaptionKind)
  return captions.length === 1 ? captions[0] : null
}

export function loadYoutubeCaptionModules(player: YoutubeCaptionPlayer) {
  for (const name of YOUTUBE_CAPTION_MODULES) {
    try { player.loadModule?.(name) } catch { /* The embed exposes only one of these module names. */ }
  }
}

export function unloadYoutubeCaptionModules(player: YoutubeCaptionPlayer) {
  for (const name of YOUTUBE_CAPTION_MODULES) {
    try { player.unloadModule?.(name) } catch { /* Already unloaded, or this module name is unsupported. */ }
  }
}

export function readYoutubeCaptionTracks(player: YoutubeCaptionPlayer) {
  for (const name of YOUTUBE_CAPTION_MODULES) {
    try {
      const tracks = tracksFromYoutubeList(player.getOption?.(name, "tracklist"))
      if (tracks.length) return tracks
    } catch { /* The module is not loaded yet. */ }
  }
  return []
}

export function youtubeCaptionLanguage(player: YoutubeCaptionPlayer) {
  for (const name of YOUTUBE_CAPTION_MODULES) {
    try {
      const value = player.getOption?.(name, "track")
      if (value && typeof value === "object" && "languageCode" in value && typeof value.languageCode === "string") return value.languageCode
    } catch { /* The module is not loaded. */ }
  }
  return ""
}

export function applyYoutubeCaptions(player: YoutubeCaptionPlayer, on: boolean, languageCode: string | null) {
  if (!on) {
    unloadYoutubeCaptionModules(player)
    return
  }
  loadYoutubeCaptionModules(player)
  if (!languageCode) return
  try { player.setOption?.("captions", "track", { languageCode }) } catch { /* Captions module is still loading. */ }
}

export function applyMediaCaptions(video: HTMLVideoElement, hls: Hls | null, tracks: CaptionTrack[], on: boolean, chosen: CaptionTrack | null) {
  if (hls && tracks.some(track => track.source === "hls")) {
    if (!on || !chosen || chosen.hlsIndex == null) {
      hls.subtitleDisplay = false
      return
    }
    const option: { lang?: string; name?: string } = {}
    if (chosen.language) option.lang = chosen.language
    if (chosen.label) option.name = chosen.label
    const selected = hls.setSubtitleOption(option)
    if (!selected && hls.subtitleTrack !== chosen.hlsIndex) hls.subtitleTrack = chosen.hlsIndex
    hls.subtitleDisplay = true
    for (let index = 0; index < video.textTracks.length; index += 1) {
      const track = video.textTracks[index]
      if (isCaptionKind(track)) watchCueLift(track)
    }
    return
  }
  const selected = on && chosen ? textTrackForChoice(video.textTracks, chosen) : null
  for (let index = 0; index < video.textTracks.length; index += 1) {
    const track = video.textTracks[index]
    if (!isCaptionKind(track)) continue
    const mode: TextTrackMode = track === selected ? "showing" : "hidden"
    if (track.mode !== mode) track.mode = mode
    if (track === selected) watchCueLift(track)
  }
}
