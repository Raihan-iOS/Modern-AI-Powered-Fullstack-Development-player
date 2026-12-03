export function parseSourceUrl(input: string) {
  const value = input.trim()
  const markdown = value.match(/^\[[^\]]*\]\(<?(https?:\/\/[^\s<>]+?)>?\)$/i)
  const url = markdown?.[1] ?? value
  try {
    const parsed = new URL(url)
    return /^https?:$/.test(parsed.protocol) && !/\s/.test(url) ? url : null
  } catch {
    return null
  }
}

export const googleHlsEndpoint = "/api/google-hls"
export const googleHlsDownloadEndpoint = "/api/google-hls-download"

export function isGoogleVideoHost(hostname: string) {
  return hostname === "googlevideo.com" || hostname.endsWith(".googlevideo.com")
}

const youtubeIdPattern = /^[\w-]{11}$/
// DASH itags that carry picture and no audio. Progressive itags such as 18 and 22 are not listed.
const videoOnlyItags = new Set([
  "133", "134", "135", "136", "137", "138", "160", "212", "264", "266", "298", "299",
  "167", "168", "169", "170", "218", "219",
  "242", "243", "244", "245", "246", "247", "248", "271", "272", "278",
  "302", "303", "308", "313", "315",
  "330", "331", "332", "333", "334", "335", "336", "337",
  "394", "395", "396", "397", "398", "399", "400", "401", "402", "571",
])

export function isYouTubeHost(hostname: string) {
  return hostname === "youtu.be"
    || hostname === "youtube.com" || hostname.endsWith(".youtube.com")
    || hostname === "youtube-nocookie.com" || hostname.endsWith(".youtube-nocookie.com")
}

export function youtubeVideoId(input: string) {
  const url = parseSourceUrl(input)
  if (!url) return null
  const parsed = new URL(url)
  if (!isYouTubeHost(parsed.hostname)) return null
  const [first, second] = parsed.pathname.split("/").filter(Boolean)
  const id = parsed.hostname === "youtu.be"
    ? first
    : first === "watch" ? parsed.searchParams.get("v")
    : first && ["shorts", "embed", "live", "v"].includes(first) ? second : null
  return id && youtubeIdPattern.test(id) ? id : null
}

export function parseYouTubeClock(raw: string) {
  const value = raw.trim().toLowerCase()
  if (/^\d+(?:\.\d+)?s?$/.test(value)) return Math.floor(Number.parseFloat(value))
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(value)
  if (!match || match[0] === "") return 0
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
}

function youtubeTimeParam(url: URL) {
  const query = url.searchParams.get("t") ?? url.searchParams.get("start") ?? url.searchParams.get("time_continue")
  if (query) return query
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""))
  return hash.get("t") ?? hash.get("start")
}

export function youtubeStartSeconds(input: string) {
  const url = parseSourceUrl(input)
  if (!url) return 0
  const raw = youtubeTimeParam(new URL(url))
  return raw ? parseYouTubeClock(raw) : 0
}

export function canonicalYouTubeUrl(input: string) {
  const id = youtubeVideoId(input)
  return id ? `https://www.youtube.com/watch?v=${id}` : null
}

export function youtubePlaybackUrl(input: string) {
  const id = youtubeVideoId(input)
  if (!id) return null
  const start = youtubeStartSeconds(input)
  return start > 0 ? `https://www.youtube.com/watch?v=${id}&t=${start}s` : `https://www.youtube.com/watch?v=${id}`
}

export function youtubeEmbedUrl(id: string, startSeconds = 0, origin?: string) {
  const params = new URLSearchParams({ enablejsapi: "1", controls: "0", disablekb: "1", rel: "0", playsinline: "1" })
  if (origin) params.set("origin", origin)
  const start = Math.floor(startSeconds)
  if (start > 0) params.set("start", String(start))
  return `https://www.youtube.com/embed/${id}?${params}`
}

export function youtubeWatchUrlFromStream(url: string) {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== "https:" || !isGoogleVideoHost(parsed.hostname)) return null
  const { pathname, searchParams } = parsed
  const source = pathname.match(/\/source\/([^/]+)(?:\/|$)/)?.[1] ?? searchParams.get("source")
  if (source !== "youtube") return null
  const explicit = searchParams.get("video_id") ?? searchParams.get("v")
  if (explicit && youtubeIdPattern.test(explicit)) return `https://www.youtube.com/watch?v=${explicit}`
  const packed = pathname.match(/\/id\/([^/]+)(?:\/|$)/)?.[1] ?? searchParams.get("id")
  if (!packed || !/^[a-f0-9]{16}$/i.test(packed)) return null
  const bytes = (packed.match(/../g) ?? []).map(pair => Number.parseInt(pair, 16))
  if (bytes.some(byte => Number.isNaN(byte))) return null
  const videoId = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  return youtubeIdPattern.test(videoId) ? `https://www.youtube.com/watch?v=${videoId}` : null
}

export function googleVideoItag(url: string) {
  try {
    const parsed = new URL(url)
    return isGoogleVideoHost(parsed.hostname) ? parsed.searchParams.get("itag") : null
  } catch { return null }
}

export function isYouTubeVideoOnly(url: string) {
  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  if (!isGoogleVideoHost(parsed.hostname)) return false
  const source = parsed.pathname.match(/\/source\/([^/]+)(?:\/|$)/)?.[1] ?? parsed.searchParams.get("source")
  if (source !== "youtube") return false
  const itag = parsed.searchParams.get("itag")
  if (itag && videoOnlyItags.has(itag)) return true
  const mime = parsed.searchParams.get("mime") ?? ""
  const codecs = /codecs="?([^";]+)/i.exec(mime)?.[1]
  return !!codecs && !/mp4a|opus|vorbis|ac-3|ec-3|flac/i.test(codecs)
}

export function googleHlsPath(url: string) {
  return `${googleHlsEndpoint}?url=${encodeURIComponent(url)}`
}

export function googleHlsDownloadPath(url: string) {
  return `${googleHlsDownloadEndpoint}?url=${encodeURIComponent(url)}`
}

export function isExpiredGoogleVideoUrl(url: string, now = Date.now()) {
  const { hostname, pathname, searchParams } = new URL(url)
  if (!isGoogleVideoHost(hostname)) return false
  const expiry = pathname.match(/\/expire\/(\d+)(?:\/|$)/)?.[1] ?? searchParams.get("expire")
  return !!expiry && /^\d+$/.test(expiry) && Number(expiry) * 1000 <= now
}
