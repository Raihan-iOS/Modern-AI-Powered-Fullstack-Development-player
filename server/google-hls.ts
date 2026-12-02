import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { spawn } from "node:child_process"
import type { Connect, Plugin } from "vite"
import { googleHlsDownloadEndpoint, googleHlsEndpoint, googleHlsPath, isGoogleVideoHost } from "../src/source-url"

function allowedUrl(value: string | null, base?: URL) {
  if (!value) return null
  try {
    const url = new URL(value, base)
    if (url.protocol === "https:" && !url.port && !url.username && !url.password && isGoogleVideoHost(url.hostname)) return url
  } catch { /* Invalid upstream URL. */ }
  return null
}

function rewritePlaylist(text: string, base: URL) {
  const rewrite = (value: string) => {
    const target = allowedUrl(value, base)
    return target ? googleHlsPath(target.href) : value
  }
  return text.split(/\r?\n/).map(line => {
    const trimmed = line.trim()
    if (!trimmed) return line
    if (!trimmed.startsWith("#")) return rewrite(trimmed)
    return line.replace(/\bURI="([^"]+)"/g, (_, uri: string) => `URI="${rewrite(uri)}"`)
  }).join("\n")
}

const relay: Connect.NextHandleFunction = async (req, res, next) => {
  const requestUrl = new URL(req.url ?? "/", "http://localhost")
  if (requestUrl.pathname !== googleHlsEndpoint) return next()

  const fail = (status: number) => { res.statusCode = status; res.end() }
  res.setHeader("Cache-Control", "no-store")
  res.setHeader("X-Content-Type-Options", "nosniff")
  if (req.method !== "GET") return fail(405)
  if (req.headers["sec-fetch-site"] === "cross-site") return fail(403)
  let target = allowedUrl(requestUrl.searchParams.get("url"))
  if (!target) return fail(400)

  const abort = new AbortController()
  res.once("close", () => abort.abort())
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30000)])
  const headers = new Headers()
  if (req.headers.range) headers.set("Range", req.headers.range)

  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
      const upstream = await fetch(target, { headers, signal, redirect: "manual" })
      if ([301, 302, 303, 307, 308].includes(upstream.status)) {
        const redirect = allowedUrl(upstream.headers.get("location"), target)
        await upstream.body?.cancel()
        if (!redirect) return fail(502)
        target = redirect
        continue
      }

      res.statusCode = upstream.status
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel()
        return res.end()
      }

      const type = upstream.headers.get("content-type") ?? ""
      if (/mpegurl/i.test(type) || /\.m3u8$/i.test(target.pathname)) {
        const manifest = await upstream.text()
        if (!manifest.trimStart().startsWith("#EXTM3U")) return fail(502)
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl")
        return res.end(rewritePlaylist(manifest, target))
      }

      res.setHeader("Content-Type", /^(video|audio)\//i.test(type) ? type : "application/octet-stream")
      for (const name of ["content-range", "accept-ranges"]) {
        const value = upstream.headers.get(name)
        if (value) res.setHeader(name, value)
      }
      await pipeline(Readable.fromWeb(upstream.body), res)
      return
    }
    return fail(502)
  } catch {
    if (!res.destroyed && !res.headersSent) fail(502)
  }
}

async function fetchDownloadResource(target: URL, signal: AbortSignal) {
  for (let redirects = 0; redirects < 6; redirects++) {
    const response = await fetch(target, { signal, redirect: "manual" })
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, target }
    const redirect = allowedUrl(response.headers.get("location"), target)
    await response.body?.cancel()
    if (!redirect) break
    target = redirect
  }
  throw new Error("Invalid Google Video redirect")
}

const download: Connect.NextHandleFunction = async (req, res, next) => {
  const requestUrl = new URL(req.url ?? "/", "http://localhost")
  if (requestUrl.pathname !== googleHlsDownloadEndpoint) return next()

  const fail = (status: number, message: string) => {
    res.statusCode = status
    res.setHeader("Content-Type", "text/plain; charset=utf-8")
    res.end(message)
  }
  res.setHeader("Cache-Control", "no-store")
  res.setHeader("X-Content-Type-Options", "nosniff")
  if (req.method !== "GET") return fail(405, "Use GET to download a stream.")
  if (req.headers["sec-fetch-site"] === "cross-site") return fail(403, "Start the download from Arc Player.")
  const target = allowedUrl(requestUrl.searchParams.get("url"))
  if (!target) return fail(400, "A Google Video HTTPS link is required.")

  const abort = new AbortController()
  res.once("close", () => abort.abort())
  let ffmpeg: ReturnType<typeof spawn> | undefined
  try {
    const manifest = await fetchDownloadResource(target, AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]))
    if (!manifest.response.ok) {
      await manifest.response.body?.cancel()
      return fail(manifest.response.status, "Google Video could not serve the playlist. Try a fresh link.")
    }
    const text = await manifest.response.text()
    if (!text.startsWith("#EXTM3U") || !/^#EXT-X-ENDLIST\s*$/m.test(text)
      || /^#EXT-X-(STREAM-INF|BYTERANGE|KEY|MAP):/m.test(text)) {
      return fail(422, "Download requires a complete, unencrypted MPEG-TS media playlist.")
    }
    const segments = text.split(/\r?\n/).map(line => line.trim())
      .filter(line => line && !line.startsWith("#"))
      .map(line => allowedUrl(line, manifest.target))
    if (!segments.length || segments.some(segment => !segment)) return fail(422, "The playlist has unsupported segment URLs.")

    async function* segmentBytes() {
      for (const segment of segments) {
        const { response } = await fetchDownloadResource(segment!, AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]))
        if (!response.ok || !response.body) {
          await response.body?.cancel()
          throw new Error(`Segment failed with HTTP ${response.status}`)
        }
        yield* Readable.fromWeb(response.body)
      }
    }

    const process = ffmpeg = spawn("ffmpeg", [
      "-v", "error", "-protocol_whitelist", "pipe", "-f", "mpegts", "-i", "pipe:0",
      "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy",
      "-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1",
    ], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] })
    const finished = new Promise<void>((resolve, reject) => {
      process.once("error", reject)
      process.once("close", code => code === 0 ? resolve() : reject(new Error("FFmpeg export failed")))
    })
    const input = pipeline(Readable.from(segmentBytes()), process.stdin!)
    const output = async () => {
      for await (const chunk of process.stdout!) {
        if (!res.headersSent) {
          res.setHeader("Content-Type", "video/mp4")
          res.setHeader("Content-Disposition", 'attachment; filename="arc-video.mp4"')
        }
        if (!res.write(chunk)) {
          await new Promise<void>(resolve => {
            const resume = () => { res.off("drain", resume); res.off("close", resume); resolve() }
            res.once("drain", resume)
            res.once("close", resume)
          })
          if (res.destroyed) return
        }
      }
    }
    abort.signal.addEventListener("abort", () => process.kill(), { once: true })
    await Promise.all([finished, input, output()])
    res.end()
  } catch {
    ffmpeg?.kill()
    abort.abort()
    if (!res.headersSent && !res.destroyed) return fail(502, "Could not export this stream. Check FFmpeg and try a fresh link.")
    res.destroy()
  }
}

export function googleHlsRelay(): Plugin {
  return {
    name: "google-hls-relay",
    configureServer(server) { server.middlewares.use(relay).use(download) },
    configurePreviewServer(server) { server.middlewares.use(relay).use(download) },
  }
}
