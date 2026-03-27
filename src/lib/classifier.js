import {
  CLASSIFICATION_CHUNK_SIZE,
  buildClassificationPrompt,
  chunkArray,
  extractJsonArray,
  normalizeClassification,
} from "./tracker-core.js";

export const ANTHROPIC_MODEL = "claude-sonnet-4-0";
export const ANTHROPIC_MAX_TOKENS = 8000;

// Experimental server-side helper only. The frontend CSP intentionally allows
// GitHub traffic but not direct browser calls to api.anthropic.com.

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch (error) {
    console.warn("Failed to parse Anthropic response JSON:", error?.message || error);
    return null;
  }
}

export async function buildAnthropicError(response) {
  const data = await readJsonSafe(response);
  const detail = data?.error?.message || data?.message || `${response.status} ${response.statusText}`;
  return new Error(`Classification failed: ${detail}`);
}

export async function classifyChunk(prs, {
  fetchImpl = fetch,
  model = ANTHROPIC_MODEL,
  maxTokens = ANTHROPIC_MAX_TOKENS,
  apiKey = "",
} = {}) {
  const headers = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (apiKey) headers["x-api-key"] = apiKey;

  const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [{ role: "user", content: buildClassificationPrompt(prs) }],
    }),
  });

  if (!response.ok) throw await buildAnthropicError(response);

  const data = await response.json();
  const text = Array.isArray(data.content)
    ? data.content.filter((block) => block.type === "text").map((block) => block.text).join("\n")
    : "";

  return extractJsonArray(text);
}

export async function classifyPRs(prs, {
  onProgress,
  fetchImpl = fetch,
  model = ANTHROPIC_MODEL,
  maxTokens = ANTHROPIC_MAX_TOKENS,
  apiKey = "",
} = {}) {
  const chunks = chunkArray(prs, CLASSIFICATION_CHUNK_SIZE);
  const classifications = [];
  let failedChunkCount = 0;
  let invalidItemCount = 0;

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    onProgress?.({ chunkIndex: index, chunkCount: chunks.length, chunk });

    try {
      const raw = await classifyChunk(chunk, { fetchImpl, model, maxTokens, apiKey });
      const valid = raw.filter((item) => Number.isInteger(item?.pr_number));
      invalidItemCount += raw.length - valid.length;
      const byNumber = new Map(valid.map((item) => [item.pr_number, item]));
      classifications.push(...chunk.map((pr) => normalizeClassification(byNumber.get(pr.pr_number), pr)));
    } catch (error) {
      console.warn(`Classification chunk ${index + 1}/${chunks.length} failed, falling back to heuristics:`, error?.message || error);
      failedChunkCount += 1;
      classifications.push(...chunk.map((pr) => normalizeClassification(null, pr)));
    }
  }

  return {
    classifications,
    failedChunkCount,
    invalidItemCount,
  };
}
