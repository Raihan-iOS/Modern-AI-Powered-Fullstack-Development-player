export type Cue = { t: number; text: string }

export type CaptionTrack = {
  baseUrl: string
  languageCode: string
  kind?: string
}

const TRACK_HOSTS = new Set(["www.youtube.com", "youtube.com", "www.youtube-nocookie.com"])

function cleanText(value: string) {
  return value.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
}

function decodeXml(value: string) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, digits: string) => {
      const code = Number(digits)
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ""
    })
}

export function mergeCues(cues: Cue[], windowSeconds = 8) {
  const merged: Cue[] = []
  for (const cue of cues) {
    const text = cleanText(cue.text)
    if (!text) continue
    const current = merged[merged.length - 1]
    if (current && cue.t - current.t < windowSeconds) {
      if (!current.text.endsWith(text)) current.text = `${current.text} ${text}`.replace(/\s+/g, " ").trim()
      continue
    }
    merged.push({ t: cue.t, text })
  }
  return merged
}

export function parseJson3(payload: unknown): Cue[] {
  if (!payload || typeof payload !== "object") return []
  const events = (payload as { events?: unknown }).events
  if (!Array.isArray(events)) return []
  const cues: Cue[] = []
  for (const event of events) {
    if (!event || typeof event !== "object") continue
    const start = (event as { tStartMs?: unknown }).tStartMs
    const segs = (event as { segs?: unknown }).segs
    if (typeof start !== "number" || !Number.isFinite(start) || !Array.isArray(segs)) continue
    const text = segs.map(segment => {
      if (!segment || typeof segment !== "object") return ""
      const utf8 = (segment as { utf8?: unknown }).utf8
      return typeof utf8 === "string" ? utf8 : ""
    }).join("")
    const cleaned = cleanText(decodeXml(text))
    if (!cleaned) continue
    cues.push({ t: Math.max(0, Math.floor(start / 1000)), text: cleaned })
  }
  return mergeCues(cues)
}

export function parseTimedTextXml(xml: string): Cue[] {
  const cues: Cue[] = []
  for (const match of xml.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const start = /(?:^|\s)start="([\d.]+)"/.exec(match[1])?.[1]
    if (!start) continue
    const text = cleanText(decodeXml(match[2]))
    if (!text) continue
    cues.push({ t: Math.max(0, Math.floor(Number(start))), text })
  }
  return mergeCues(cues)
}

export function chooseTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const usable = tracks.filter(track => {
    if (!track.baseUrl || !track.languageCode) return false
    try {
      const url = new URL(track.baseUrl)
      return url.protocol === "https:" && TRACK_HOSTS.has(url.hostname)
    } catch {
      return false
    }
  })
  const score = (track: CaptionTrack) => {
    const language = track.languageCode.toLowerCase()
    const manual = track.kind === "asr" ? 0 : 3
    if (language === "bn" || language.startsWith("bn-")) return 20 + manual
    if (language === "en" || language.startsWith("en-")) return 8 + manual
    return 1 + manual
  }
  return usable.sort((a, b) => score(b) - score(a))[0] ?? null
}

export function cuesToPrompt(cues: Cue[], maxChars = 70000) {
  const lines = cues.map(cue => `[${cue.t}] ${cue.text}`)
  const full = lines.join("\n")
  if (full.length <= maxChars) return full
  let count = lines.length
  while (count > 1) {
    const step = lines.length / count
    const picked: string[] = []
    let previous = -1
    for (let index = 0; index < count; index++) {
      const at = Math.min(lines.length - 1, Math.floor(index * step))
      if (at === previous) continue
      previous = at
      picked.push(lines[at])
    }
    const text = picked.join("\n")
    if (text.length <= maxChars) return `${text}\n[transcript sampled across the class to stay within the token budget]`
    count = Math.floor(count * 0.75)
  }
  return lines[0]?.slice(0, maxChars) ?? ""
}

export function transcriptWindow(transcript: string, start: number, end: number) {
  return transcript.split("\n").filter(line => {
    const time = Number(/^\[(\d+)\]/.exec(line)?.[1])
    return Number.isFinite(time) && time >= start && time <= end
  }).join("\n")
}

function tracksFromPlayer(payload: unknown): CaptionTrack[] {
  const captions = payload && typeof payload === "object"
    ? (payload as { captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: unknown } } }).captions
    : undefined
  const tracks = captions?.playerCaptionsTracklistRenderer?.captionTracks
  if (!Array.isArray(tracks)) return []
  return tracks.flatMap(track => {
    if (!track || typeof track !== "object") return []
    const item = track as { baseUrl?: unknown; languageCode?: unknown; kind?: unknown }
    if (typeof item.baseUrl !== "string" || typeof item.languageCode !== "string") return []
    return [{ baseUrl: item.baseUrl, languageCode: item.languageCode, kind: typeof item.kind === "string" ? item.kind : undefined }]
  })
}

function tracksFromList(xml: string, videoId: string): CaptionTrack[] {
  const tracks: CaptionTrack[] = []
  for (const match of xml.matchAll(/<track\b([^>]*)\/?>/gi)) {
    const language = /(?:^|\s)lang_code="([^"]+)"/.exec(match[1])?.[1]
    if (!language) continue
    const kind = /(?:^|\s)kind="([^"]+)"/.exec(match[1])?.[1]
    const url = new URL("https://www.youtube.com/api/timedtext")
    url.searchParams.set("v", videoId)
    url.searchParams.set("lang", language)
    if (kind) url.searchParams.set("kind", kind)
    tracks.push({ baseUrl: url.toString(), languageCode: language, kind })
  }
  return tracks
}

async function readTracks(videoId: string, fetchImpl: typeof fetch): Promise<CaptionTrack[]> {
  const player = await fetchImpl("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept-Language": "bn,en;q=0.8" },
    body: JSON.stringify({
      context: { client: { clientName: "ANDROID", clientVersion: "19.28.35", hl: "bn", gl: "BD" } },
      videoId,
    }),
    signal: AbortSignal.timeout(12000),
  })
  if (player.ok) {
    const tracks = tracksFromPlayer(await player.json())
    if (tracks.length) return tracks
  } else await player.body?.cancel()

  const list = await fetchImpl(`https://www.youtube.com/api/timedtext?type=list&v=${encodeURIComponent(videoId)}`, {
    signal: AbortSignal.timeout(12000),
  })
  if (!list.ok) {
    await list.body?.cancel()
    return []
  }
  return tracksFromList(await list.text(), videoId)
}

export async function fetchTranscript(videoId: string, fetchImpl: typeof fetch): Promise<Cue[] | null> {
  try {
    const track = chooseTrack(await readTracks(videoId, fetchImpl))
    if (!track) return null
    const url = new URL(track.baseUrl)
    url.searchParams.set("fmt", "json3")
    const response = await fetchImpl(url, {
      headers: { "Accept-Language": "bn,en;q=0.8" },
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const body = await response.text()
    const cues = body.trimStart().startsWith("{") || body.trimStart().startsWith("[")
      ? parseJson3(JSON.parse(body) as unknown)
      : parseTimedTextXml(body)
    return cues.length ? cues : null
  } catch {
    return null
  }
}
