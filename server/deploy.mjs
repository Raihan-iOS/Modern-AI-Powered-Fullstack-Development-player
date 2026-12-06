import { spawn } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const directory = dirname(fileURLToPath(import.meta.url))
const configPath = resolve(directory, "wrangler.toml")
const namespaceTitle = "arc-player-study"
const localId = "0123456789abcdef0123456789abcdef"
const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? ""
const token = process.env.CLOUDFLARE_API_TOKEN ?? ""

if (!/^[0-9a-f]{32}$/i.test(account)) throw new Error("CLOUDFLARE_ACCOUNT_ID must be the 32-character account id.")
if (!token) throw new Error("CLOUDFLARE_API_TOKEN is empty.")
if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is empty.")

const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
const api = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces`

async function cloudflare(url, init) {
  const response = await fetch(url, { ...init, headers })
  const body = await response.json()
  if (!response.ok || body.success === false) {
    const detail = Array.isArray(body.errors) ? body.errors.map(error => error.message).join("; ") : response.statusText
    throw new Error(detail || "Cloudflare request failed.")
  }
  return body
}

let namespaceId = ""
for (let page = 1; page <= 10 && !namespaceId; page++) {
  const listed = await cloudflare(`${api}?page=${page}&per_page=100`)
  const found = (listed.result ?? []).find(item => item.title === namespaceTitle)
  if (found?.id) namespaceId = found.id
  if ((listed.result ?? []).length < 100) break
}
if (!namespaceId) {
  const created = await cloudflare(api, { method: "POST", body: JSON.stringify({ title: namespaceTitle }) })
  namespaceId = created.result?.id ?? ""
}
if (!/^[0-9a-f]{32}$/i.test(namespaceId)) throw new Error("Cloudflare did not return a KV namespace id.")
process.stdout.write(`Using KV namespace ${namespaceTitle} (${namespaceId}).\n`)

function run(args, input) {
  return new Promise((done, reject) => {
    const child = spawn("npx", ["wrangler", ...args], { stdio: ["pipe", "pipe", "pipe"] })
    let stdout = ""
    child.stdout.on("data", chunk => { stdout += chunk })
    child.stderr.on("data", chunk => process.stderr.write(chunk))
    child.stdin.end(input ?? "")
    child.on("error", reject)
    child.on("close", code => code === 0 ? done(stdout) : reject(new Error(`wrangler ${args.join(" ")} exited ${code}`)))
  })
}

const original = await readFile(configPath, "utf8")
const marker = `id = "${localId}"`
if (!original.includes(marker)) throw new Error("server/wrangler.toml is missing the local KV id.")
await writeFile(configPath, original.replace(marker, `id = "${namespaceId}"`))
try {
  process.stdout.write(await run(["deploy", "--config", configPath]))
  await run(["secret", "put", "GEMINI_API_KEY", "--config", configPath], process.env.GEMINI_API_KEY)
  process.stdout.write("Stored GEMINI_API_KEY on the worker.\n")
} finally {
  await writeFile(configPath, original)
}
