export type EmbeddingProvider = "voyage" | "nomic";

export interface EmbeddingModelDefinition {
  /** Identifier sent to the provider and stored with every embedding row. */
  id: string;
  provider: EmbeddingProvider;
  /** Size of the vectors produced by this model. Vectors of different sizes must never be compared. */
  dimensions: number;
  /** Maximum number of input tokens accepted by the model. */
  maxTokens: number;
}

export const VOYAGE_4_LARGE: EmbeddingModelDefinition = {
  id: "voyage-4-large",
  provider: "voyage",
  dimensions: 1024,
  maxTokens: 32_000,
};

export const NOMIC_EMBED_V1_5: EmbeddingModelDefinition = {
  id: "nomic-embed-text-v1.5",
  provider: "nomic",
  dimensions: 768,
  maxTokens: 8_192,
};

export const EMBEDDING_MODELS: EmbeddingModelDefinition[] = [VOYAGE_4_LARGE, NOMIC_EMBED_V1_5];

export function resolveEmbeddingModel(id?: string | null): EmbeddingModelDefinition {
  if (!id) {
    return VOYAGE_4_LARGE;
  }
  const model = EMBEDDING_MODELS.find((candidate) => candidate.id === id);
  if (!model) {
    throw new Error(`Unsupported embedding model "${id}". Supported models: ${EMBEDDING_MODELS.map((candidate) => candidate.id).join(", ")}`);
  }
  return model;
}

/**
 * Rough token estimate (about four characters per token) used to keep inputs
 * inside the context window of the configured model without a tokenizer dependency.
 */
export const CHARS_PER_TOKEN = 4;

/**
 * Clips text that would not fit in the model context window. Returns the clipped
 * text and whether anything was removed so the caller can log it.
 */
export function truncateToModelLimit(text: string, model: EmbeddingModelDefinition): { text: string; truncated: boolean } {
  const maxChars = model.maxTokens * CHARS_PER_TOKEN;
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const slice = text.slice(0, maxChars);
  const lastBreak = Math.max(slice.lastIndexOf("\n"), slice.lastIndexOf(" "));
  return {
    text: lastBreak > maxChars * 0.8 ? slice.slice(0, lastBreak) : slice,
    truncated: true,
  };
}
