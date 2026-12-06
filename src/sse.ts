export type SseEvent = { event: string; data: string }

export function encodeSseEvent(event: string, data: unknown) {
  const payload = typeof data === "string" ? data : JSON.stringify(data)
  return `event: ${event}\ndata: ${payload}\n\n`
}

export function consumeSse(buffer: string, chunk: string) {
  const text = buffer + chunk
  const parts = text.split(/\n\n/)
  const rest = parts.pop() ?? ""
  const events: SseEvent[] = []
  for (const part of parts) {
    if (!part.trim()) continue
    let event = "message"
    const dataLines: string[] = []
    for (const line of part.split(/\n/)) {
      if (line.startsWith(":")) continue
      if (line.startsWith("event:")) event = line.slice(6).trim()
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""))
    }
    if (dataLines.length) events.push({ event, data: dataLines.join("\n") })
  }
  return { buffer: rest, events }
}
