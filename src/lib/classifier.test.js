import { buildAnthropicError, classifyChunk, classifyPRs } from "./classifier.js";
import { normalizeSearchItem, pickKeyPaths } from "./tracker-core.js";
import mockScan from "../fixtures/mock-scan.json";

function makeResponse(body, { status = 200, headers = {} } = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value)])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get(name) {
        return normalizedHeaders.get(String(name).toLowerCase()) || null;
      },
    },
    async json() {
      return body;
    },
  };
}

function buildMockPR(overrides = {}) {
  const base = normalizeSearchItem(mockScan.search.items[0]);
  return {
    ...base,
    changed_files_count: mockScan.details[String(base.pr_number)]?.changed_files ?? 0,
    key_paths: pickKeyPaths(mockScan.files[String(base.pr_number)] || []),
    file_paths: (mockScan.files[String(base.pr_number)] || []).map((f) => f.filename),
    category: "Brave Wallet",
    impact: "high",
    summary: "Adds wallet panel indicator.",
    is_feature: true,
    confidence: 0.93,
    ...overrides,
  };
}

function makeAnthropicSuccess(classifications) {
  return makeResponse({
    content: [{ type: "text", text: JSON.stringify(classifications) }],
  });
}

describe("classifyChunk", () => {
  test("happy path: parses content blocks and returns classification array", async () => {
    const pr = buildMockPR();
    const classification = {
      pr_number: pr.pr_number,
      category: "Brave Wallet",
      impact: "high",
      summary: "A wallet change.",
      is_feature: true,
      confidence: 0.93,
    };
    const fetchImpl = vi.fn(async () => makeAnthropicSuccess([classification]));

    const result = await classifyChunk([pr], { fetchImpl });
    expect(result).toHaveLength(1);
    expect(result[0].pr_number).toBe(pr.pr_number);
    expect(result[0].category).toBe("Brave Wallet");
  });

  test("sends Content-Type and anthropic-version headers on every request", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () => makeAnthropicSuccess([]));

    await classifyChunk([pr], { fetchImpl }).catch(() => {});
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.headers["anthropic-version"]).toBe("2023-06-01");
  });

  test("includes x-api-key header when apiKey is provided", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () => makeAnthropicSuccess([]));

    await classifyChunk([pr], { fetchImpl, apiKey: "sk-ant-test-key" }).catch(() => {});
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers["x-api-key"]).toBe("sk-ant-test-key");
  });

  test("omits x-api-key header when apiKey is empty", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () => makeAnthropicSuccess([]));

    await classifyChunk([pr], { fetchImpl, apiKey: "" }).catch(() => {});
    const [, init] = fetchImpl.mock.calls[0];
    expect("x-api-key" in init.headers).toBe(false);
  });

  test("throws with error.message from response body on API error", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () =>
      makeResponse({ error: { message: "Invalid API key" } }, { status: 401 })
    );

    await expect(classifyChunk([pr], { fetchImpl })).rejects.toThrow("Invalid API key");
  });

  test("throws including status code when error body has no message field", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () => makeResponse({}, { status: 503 }));

    await expect(classifyChunk([pr], { fetchImpl })).rejects.toThrow("503");
  });

  test("handles non-text content blocks gracefully (returns empty from extractJsonArray attempt)", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () =>
      makeResponse({ content: [{ type: "tool_use", id: "x" }] })
    );

    await expect(classifyChunk([pr], { fetchImpl })).rejects.toThrow("No valid JSON array");
  });
});

describe("classifyPRs", () => {
  test("processes PRs and maps classification results back by pr_number", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () =>
      makeAnthropicSuccess([{
        pr_number: pr.pr_number,
        category: "Brave Wallet",
        impact: "high",
        summary: "A wallet change.",
        is_feature: true,
        confidence: 0.93,
      }])
    );

    const { classifications, failedChunkCount, invalidItemCount } = await classifyPRs([pr], { fetchImpl });
    expect(classifications).toHaveLength(1);
    expect(classifications[0].category).toBe("Brave Wallet");
    expect(classifications[0].pr_number).toBe(pr.pr_number);
    expect(failedChunkCount).toBe(0);
    expect(invalidItemCount).toBe(0);
  });

  test("increments failedChunkCount and falls back to heuristics on chunk failure", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () =>
      makeResponse({ error: { message: "Server error" } }, { status: 500 })
    );

    const { classifications, failedChunkCount } = await classifyPRs([pr], { fetchImpl });
    expect(failedChunkCount).toBe(1);
    expect(classifications).toHaveLength(1);
    // Falls back to heuristic — category is still a valid value
    expect(classifications[0].category).toBeTruthy();
  });

  test("counts items missing pr_number as invalidItemCount", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () =>
      makeAnthropicSuccess([
        { pr_number: pr.pr_number, category: "Brave Wallet", impact: "high", summary: "Valid.", is_feature: true, confidence: 0.9 },
        { category: "Other" }, // missing pr_number — should count as invalid
      ])
    );

    const { classifications, invalidItemCount } = await classifyPRs([pr], { fetchImpl });
    expect(invalidItemCount).toBe(1);
    expect(classifications).toHaveLength(1);
  });

  test("passes apiKey through to classifyChunk", async () => {
    const pr = buildMockPR();
    const fetchImpl = vi.fn(async () => makeAnthropicSuccess([]));

    await classifyPRs([pr], { fetchImpl, apiKey: "sk-ant-passthrough" }).catch(() => {});
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers["x-api-key"]).toBe("sk-ant-passthrough");
  });
});

describe("buildAnthropicError", () => {
  test("extracts error.message from JSON body", async () => {
    const response = makeResponse({ error: { message: "rate limit exceeded" } }, { status: 429 });
    const error = await buildAnthropicError(response);
    expect(error.message).toContain("rate limit exceeded");
  });

  test("falls back to status and statusText when body has no message", async () => {
    const response = makeResponse({}, { status: 503 });
    const error = await buildAnthropicError(response);
    expect(error.message).toMatch(/503/);
  });

  test("uses top-level message field when error.message is absent", async () => {
    const response = makeResponse({ message: "Upstream error" }, { status: 502 });
    const error = await buildAnthropicError(response);
    expect(error.message).toContain("Upstream error");
  });
});
