import { afterEach, describe, expect, it, mock } from "bun:test";
import { VoyageAIClient } from "voyageai";
import { Embedding, NOMIC_EMBEDDING_URL } from "../src/adapters/embedding/embedding";
import { CHARS_PER_TOKEN, NOMIC_EMBED_V1_5, resolveEmbeddingModel, truncateToModelLimit, VOYAGE_4_LARGE } from "../src/adapters/embedding/models";
import { Context } from "../src/types/index";

const originalFetch = globalThis.fetch;

const VOYAGE_MODEL_ID = "voyage-4-large";
const NOMIC_MODEL_ID = "nomic-embed-text-v1.5";

afterEach(() => {
  globalThis.fetch = originalFetch;
});

async function expectRejects(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => null,
    (reason: Error) => reason
  );
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toMatch(pattern);
}

function createContext(env: Record<string, string | undefined> = {}) {
  const warn = mock(() => {});
  const context = {
    env,
    logger: { warn, debug: mock(() => {}), info: mock(() => {}), error: mock(() => {}) },
  } as unknown as Context;
  return { context, warn };
}

function createVoyageClient(embeddings: number[][]) {
  return {
    embed: mock(async (request: { input: string[]; model: string; outputDimension?: number; inputType?: string }) => ({
      data: embeddings.map((embedding) => ({ embedding })),
      request,
    })),
  } as unknown as VoyageAIClient & { embed: ReturnType<typeof mock> };
}

describe("embedding model registry", () => {
  it("defaults to voyage-4-large when no model is configured", () => {
    expect(resolveEmbeddingModel()).toBe(VOYAGE_4_LARGE);
    expect(resolveEmbeddingModel(null)).toBe(VOYAGE_4_LARGE);
    expect(resolveEmbeddingModel("")).toBe(VOYAGE_4_LARGE);
  });

  it("resolves every known model by id", () => {
    expect(resolveEmbeddingModel(VOYAGE_MODEL_ID)).toBe(VOYAGE_4_LARGE);
    expect(resolveEmbeddingModel(NOMIC_MODEL_ID)).toBe(NOMIC_EMBED_V1_5);
  });

  it("rejects unknown model ids", () => {
    expect(() => resolveEmbeddingModel("text-embedding-3-large")).toThrow(/Unsupported embedding model/);
  });

  it("truncates text that does not fit the model context window", () => {
    const shortText = "hello world";
    expect(truncateToModelLimit(shortText, NOMIC_EMBED_V1_5)).toEqual({ text: shortText, truncated: false });

    const longText = "word ".repeat(NOMIC_EMBED_V1_5.maxTokens); // far beyond the token limit
    const result = truncateToModelLimit(longText, NOMIC_EMBED_V1_5);

    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(NOMIC_EMBED_V1_5.maxTokens * CHARS_PER_TOKEN);
  });
});

describe("Embedding adapter", () => {
  it("uses the configured Voyage model and records its metadata", async () => {
    const { context } = createContext({ EMBEDDING_MODEL: VOYAGE_MODEL_ID });
    const voyage = createVoyageClient([[0.1, 0.2]]);
    const adapter = new Embedding(voyage, context);

    const embedding = await adapter.createEmbedding("some text");

    expect(embedding).toEqual([0.1, 0.2]);
    expect(adapter.modelMetadata).toEqual({ embedding_model: VOYAGE_MODEL_ID, embedding_dim: 1024 });
    const request = voyage.embed.mock.calls[0]?.[0] as unknown as { model: string; outputDimension: number; inputType: string };
    expect(request.model).toBe(VOYAGE_MODEL_ID);
    expect(request.outputDimension).toBe(1024);
    expect(request.inputType).toBe("document");
  });

  it("calls the Nomic API with the model task type and token limit", async () => {
    const fetchMock = mock(async () => new Response(JSON.stringify({ embeddings: [[0.3, 0.4]] }), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { context } = createContext({ EMBEDDING_MODEL: NOMIC_MODEL_ID, NOMIC_API_KEY: "nomic-key" });
    const adapter = new Embedding(createVoyageClient([]), context);

    const embeddings = await adapter.createEmbeddings(["some text"], "query");

    expect(embeddings).toEqual([[0.3, 0.4]]);
    expect(adapter.modelMetadata).toEqual({ embedding_model: NOMIC_MODEL_ID, embedding_dim: 768 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(NOMIC_EMBEDDING_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer nomic-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(NOMIC_MODEL_ID);
    expect(body.task_type).toBe("search_query");
    expect(body.max_tokens_per_text).toBe(8192);
    expect(body.long_text_mode).toBe("truncate");
  });

  it("requires an API key for Nomic models", async () => {
    const { context } = createContext({ EMBEDDING_MODEL: NOMIC_MODEL_ID });
    const adapter = new Embedding(createVoyageClient([]), context);
    await expectRejects(adapter.createEmbedding("some text"), /NOMIC_API_KEY/);
  });

  it("surfaces Nomic API errors", async () => {
    globalThis.fetch = mock(async () => new Response("bad request", { status: 400 })) as unknown as typeof fetch;
    const { context } = createContext({ EMBEDDING_MODEL: NOMIC_MODEL_ID, NOMIC_API_KEY: "nomic-key" });
    const adapter = new Embedding(createVoyageClient([]), context);
    await expectRejects(adapter.createEmbedding("some text"), /status 400/);
  });

  it("warns when an input is truncated to the model limit", async () => {
    const { context, warn } = createContext({ EMBEDDING_MODEL: NOMIC_MODEL_ID, NOMIC_API_KEY: "nomic-key" });
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ embeddings: [[0.5]] }), { status: 200 })) as unknown as typeof fetch;
    const adapter = new Embedding(createVoyageClient([]), context);

    await adapter.createEmbedding("x".repeat(NOMIC_EMBED_V1_5.maxTokens * CHARS_PER_TOKEN + 1));

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("rejects null text", async () => {
    const { context } = createContext();
    const adapter = new Embedding(createVoyageClient([]), context);
    await expectRejects(adapter.createEmbedding(null), /Text is null/);
  });
});
