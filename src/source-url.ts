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

export function youtubeWatchUrlFromStream(url: string) {
  const parsed = new URL(url)
  if (parsed.protocol !== "https:" || !isGoogleVideoHost(parsed.hostname)) return null
  const { pathname, searchParams } = parsed
  const source = pathname.match(/\/source\/([^/]+)(?:\/|$)/)?.[1] ?? searchParams.get("source")
  const id = pathname.match(/\/id\/([^/]+)(?:\/|$)/)?.[1] ?? searchParams.get("id")
  if (source !== "youtube" || !id || !/^[a-f0-9]{16}$/i.test(id)) return null

  const bytes = (id.match(/../g) ?? []).map(pair => parseInt(pair, 16))
  const videoId = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  return `https://www.youtube.com/watch?v=${videoId}`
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
