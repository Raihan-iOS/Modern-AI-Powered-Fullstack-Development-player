import { spawn } from "node:child_process"
import { mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { isVideoId, validateQuiz, validateSummary } from "../src/study-schema"
import { callGemini, callGeminiRaw, DEFAULT_GEMINI_MODEL, frameExtractBody, parseModelJson, type TokenUsage } from "../server/worker/gemini"
import { cuesToPrompt, fetchTranscript } from "../server/worker/transcript"
import { concatImageList, DEFAULT_INTERVAL_SECONDS, dryRunReport, FRAME_BATCH_SIZE, hashesFromGrayRaw, keepChanged, mergeSnippets, parsePtsTimes, sampleFilter, sceneFilter, thinSceneFrames, type Snippet } from "./frames"

const root = resolve(fileURLToPath(new URL("..", import.meta.url)))
const tutorialsPath = join(root, "src/data/tutorials.json")

function args() {
  const values = process.argv.slice(2)
  const videoId = values.find(value => !value.startsWith("--"))
  const intervalFlag = values.find(value => value.startsWith("--interval="))
  const interval = intervalFlag ? Number(intervalFlag.slice("--interval=".length)) : DEFAULT_INTERVAL_SECONDS
  return { videoId, dryRun: values.includes("--dry-run"), interval: Number.isFinite(interval) && interval >= 10 && interval <= 20 ? interval : DEFAULT_INTERVAL_SECONDS }
}

function run(command: string, commandArgs: string[], echo = false) {
  return new Promise<{ stdout: Buffer; stderr: string }>((done, reject) => {
    const child = spawn(command, commandArgs, { stdio: ["ignore", "pipe", "pipe"] })
    const stdout: Buffer[] = []
    let stderr = ""
    child.stdout.on("data", chunk => {
      stdout.push(chunk)
      if (echo) process.stdout.write(chunk)
    })
    child.stderr.on("data", chunk => {
      stderr += chunk
      if (echo) process.stderr.write(chunk)
    })
    child.on("error", reject)
    child.on("close", code => code === 0 ? done({ stdout: Buffer.concat(stdout), stderr }) : reject(new Error(`${command} exited ${code}\n${stderr.slice(-1500)}`)))
  })
}

async function framesAt(video: string, directory: string, prefix: string, filter: string, variableRate = false) {
  const outputName = join(directory, `${prefix}_%06d.jpg`)
  const argsFor = (rateFlag: string[]) => ["-hide_banner", "-y", "-i", video, ...rateFlag, "-vf", filter, "-q:v", "5", outputName]
  let output
  try {
    output = await run("ffmpeg", argsFor(variableRate ? ["-fps_mode", "vfr"] : []))
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    if (!variableRate || !/fps_mode|Unrecognized option/i.test(message)) throw error
    for (const name of await readdir(directory)) {
      if (name.startsWith(`${prefix}_`)) await unlink(join(directory, name))
    }
    output = await run("ffmpeg", argsFor(["-vsync", "vfr"]))
  }
  const times = parsePtsTimes(output.stderr)
  const files = (await readdir(directory)).filter(name => name.startsWith(`${prefix}_`)).sort()
  if (times.length && times.length !== files.length) {
    throw new Error(`ffmpeg wrote ${files.length} ${prefix} frames but logged ${times.length} timestamps.`)
  }
  return files.map((name, index) => ({ path: join(directory, name), t: times[index] ?? index * DEFAULT_INTERVAL_SECONDS }))
}

async function hashFrames(paths: string[], directory: string) {
  if (!paths.length) return []
  const listPath = join(directory, "hash-frames.txt")
  await writeFile(listPath, concatImageList(paths))
  const argsFor = (rateFlag: string[]) => ["-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listPath, "-vf", "scale=9:8,format=gray", ...rateFlag, "-f", "rawvideo", "pipe:1"]
  let raw
  try {
    raw = await run("ffmpeg", argsFor(["-fps_mode", "vfr"]))
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    if (!/fps_mode|Unrecognized option/i.test(message)) throw error
    raw = await run("ffmpeg", argsFor(["-vsync", "vfr"]))
  }
  return hashesFromGrayRaw(raw.stdout, paths.length)
}

function objectFromModel(text: string) {
  const parsed = parseModelJson(text)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Gemini returned a note that did not match the study schema. Nothing was written.")
  }
  return parsed as Record<string, unknown>
}

function addUsage(total: TokenUsage, next: TokenUsage | null) {
  if (!next) return total
  total.prompt += next.prompt
  total.output += next.output
  total.total += next.total
  return total
}

async function main() {
  const { videoId, dryRun, interval } = args()
  if (!videoId || !isVideoId(videoId)) {
    console.error("Usage: npm run prepare-tutorial -- <videoId> [--dry-run] [--interval=15]")
    process.exit(1)
  }
  await run("yt-dlp", ["--version"])
  await run("ffmpeg", ["-version"])
  const directory = await mkdtemp(join(tmpdir(), "arc-prepare-"))
  const usage: TokenUsage = { prompt: 0, output: 0, total: 0 }
  try {
    const video = join(directory, "video.mp4")
    console.log(`Downloading ${videoId} at up to 720p…`)
    await run("yt-dlp", ["-f", "bv*[height<=720]+ba/b[height<=720]", "--merge-output-format", "mp4", "-o", video, `https://www.youtube.com/watch?v=${videoId}`], true)
    const sampled = await framesAt(video, directory, "sample", sampleFilter(interval))
    const extractedScenes = await framesAt(video, directory, "scene", sceneFilter(), true)
    const thinned = thinSceneFrames(extractedScenes)
    if (thinned.dropped) {
      console.warn(`scene frames: kept ${thinned.frames.length} of ${extractedScenes.length} after a ${thinned.capped ? "hard cap" : "minimum gap"}`)
    }
    const frames = [...sampled, ...thinned.frames]
    const hashes = await hashFrames(frames.map(frame => frame.path), directory)
    const hashed = frames.map((frame, index) => ({ ...frame, hash: hashes[index] }))
    const kept = keepChanged(hashed)
    const cues = await fetchTranscript(videoId, fetch)
    const transcript = cues?.length ? cuesToPrompt(cues) : ""
    console.log(dryRunReport({ videoId, sampled: sampled.length, scene: thinned.frames.length, kept: kept.length, transcriptChars: transcript.length }))
    if (dryRun) return

    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? ""
    if (!apiKey) throw new Error("Set GEMINI_API_KEY. A dry run does not need it.")
    const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
    const snippets: Snippet[] = []
    if (kept.length) {
      for (let index = 0; index < kept.length; index += FRAME_BATCH_SIZE) {
        const batch = kept.slice(index, index + FRAME_BATCH_SIZE)
        const start = batch[0].t
        const end = batch[batch.length - 1].t + interval
        const window = transcript.split("\n").filter(line => {
          const time = Number(/^\[(\d+)\]/.exec(line)?.[1])
          return Number.isFinite(time) && time >= start && time < end
        }).join("\n")
        const images = await Promise.all(batch.map(async frame => ({ t: frame.t, data: (await readFile(frame.path)).toString("base64") })))
        const extracted = await callGeminiRaw({
          fetchImpl: fetch, apiKey, model,
          body: frameExtractBody(images, window),
          timeoutMs: 90000,
        })
        addUsage(usage, extracted.usage)
        const parsed = parseModelJson(extracted.text) as { snippets?: Snippet[] }
        if (Array.isArray(parsed.snippets)) snippets.push(...parsed.snippets.filter(item => item && typeof item.code === "string" && item.code.trim()))
        console.log(`frames ${index + 1}-${index + batch.length}: prompt ${extracted.usage?.prompt ?? "?"} output ${extracted.usage?.output ?? "?"}`)
      }
    }
    const code = mergeSnippets([snippets])
    const extra = code.map(item => `[${item.t}] ${item.title}\n${item.code}${item.output ? `\noutput: ${item.output}` : ""}`).join("\n\n")
    const mode = code.length ? "frames" as const : "transcript" as const
    const summaryCall = await callGemini({
      fetchImpl: fetch, apiKey, model, type: "summary", mode, transcript, extra, repair: false,
    })
    addUsage(usage, summaryCall.usage)
    const quizCall = await callGemini({
      fetchImpl: fetch, apiKey, model, type: "quiz", mode, transcript, extra, repair: false,
    })
    addUsage(usage, quizCall.usage)
    const source = mode === "frames" ? "frames" : "transcript"
    const summary = validateSummary({ ...objectFromModel(summaryCall.text), codeSource: source }, videoId)
    const quiz = validateQuiz({ ...objectFromModel(quizCall.text), codeSource: source }, videoId)
    if (!summary || !quiz) throw new Error("Gemini returned a note that did not match the study schema. Nothing was written.")
    const current = JSON.parse(await readFile(tutorialsPath, "utf8")) as Record<string, unknown>
    current[videoId] = { ...summary, quiz: quiz.quiz }
    await writeFile(tutorialsPath, `${JSON.stringify(current, null, 2)}\n`)
    console.log(`actual tokens: prompt ${usage.prompt} output ${usage.output} total ${usage.total}`)
    console.log(`Wrote ${videoId} (${summary.codeSource}, ${summary.code.length} code blocks) to src/data/tutorials.json`)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const entry = process.argv[1] ? resolve(process.argv[1]) : ""
if (entry === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
