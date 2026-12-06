export const PAGES_ORIGIN = "https://raihan-ios.github.io"
export const RATE_LIMIT = 10
export const RATE_WINDOW_SECONDS = 60 * 60

export type StudyKv = {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

export function allowedOrigin(origin: string | null, extra: string[] = []) {
  if (!origin) return null
  if (origin === PAGES_ORIGIN || extra.includes(origin)) return origin
  try {
    const url = new URL(origin)
    const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    return local ? origin : null
  } catch {
    return null
  }
}

export function corsHeaders(origin: string | null, extra: string[] = []) {
  const allowed = allowedOrigin(origin, extra)
  if (!allowed) return null
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  }
}

export function jsonResponse(body: unknown, status: number, cors: Record<string, string> | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors },
  })
}

export function clientAddress(request: Request) {
  const raw = request.headers.get("CF-Connecting-IP") || "local"
  const address = raw.trim()
  return /^[\w.:]+$/.test(address) && address.length <= 64 ? address : "unknown"
}

export async function takeRateToken(kv: StudyKv, address: string, now: number) {
  const bucket = Math.floor(now / 1000 / RATE_WINDOW_SECONDS)
  const key = `rate:${address}:${bucket}`
  const current = Number(await kv.get(key) || "0")
  if (!Number.isFinite(current) || current >= RATE_LIMIT) return false
  await kv.put(key, String(current + 1), { expirationTtl: RATE_WINDOW_SECONDS * 2 })
  return true
}
