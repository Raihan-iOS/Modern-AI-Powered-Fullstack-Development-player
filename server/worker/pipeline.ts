import { stepLabel, validateStudy, type ProgressUpdate, type StudyDocument, type StudyType } from "../../src/study-schema"
import { callGemini, parseModelJson, StudyError } from "./gemini"
import { cuesToPrompt, fetchTranscript } from "./transcript"

export async function generateStudy(options: {
  videoId: string
  type: StudyType
  apiKey: string
  model: string
  fetchImpl?: typeof fetch
  onProgress?: (update: ProgressUpdate) => void
}): Promise<StudyDocument> {
  if (!options.apiKey.trim()) throw new StudyError("The study service has no Gemini API key.", 500)
  const fetchImpl = options.fetchImpl ?? fetch
  const report = (step: ProgressUpdate["step"], progress: number) => {
    options.onProgress?.({ step, progress, label: stepLabel(step, options.type) })
  }

  report("transcript", 0.1)
  const cues = await fetchTranscript(options.videoId, fetchImpl)
  const transcript = cues?.length ? cuesToPrompt(cues) : null
  const youtubeUrl = `https://www.youtube.com/watch?v=${options.videoId}`
  report("analyse", 0.36)
  report("write", 0.52)

  const first = await callGemini({
    fetchImpl, apiKey: options.apiKey, model: options.model, type: options.type, youtubeUrl, transcript, repair: false,
  })
  const parsed = readModel(options.type, options.videoId, first)
  if (parsed) return parsed

  const second = await callGemini({
    fetchImpl, apiKey: options.apiKey, model: options.model, type: options.type, youtubeUrl, transcript, repair: true,
  })
  const repaired = readModel(options.type, options.videoId, second)
  if (!repaired) throw new StudyError("The model returned a study note that did not match the expected shape. Try again.")
  return repaired
}

function readModel(type: StudyType, videoId: string, text: string) {
  try {
    return validateStudy(parseModelJson(text), videoId, type)
  } catch {
    return null
  }
}
