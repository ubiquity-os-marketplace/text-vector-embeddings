import { VoyageAIClient } from "voyageai";
import { EmbedRequestInputType } from "voyageai/api/types/EmbedRequestInputType.js";
import { Context } from "../../types/index";
import { EmbeddingModelDefinition, resolveEmbeddingModel, truncateToModelLimit } from "./models";

export const NOMIC_EMBEDDING_URL = "https://api-atlas.nomic.ai/v1/embedding/text";

type NomicEmbeddingResponse = {
  embeddings?: number[][];
};

/**
 * Creates embeddings with the model configured through `EMBEDDING_MODEL`
 * (defaults to voyage-4-large when unset).
 *
 * Vectors from different models live in unrelated latent spaces, so every
 * embedding is tagged with its model and dimension, and similarity matching is
 * scoped to a single model (see the `documents` migration).
 */
export class Embedding {
  protected context: Context;
  readonly model: EmbeddingModelDefinition;
  private readonly _voyageClient: VoyageAIClient;

  constructor(voyageClient: VoyageAIClient, context: Context) {
    this._voyageClient = voyageClient;
    this.context = context;
    this.model = resolveEmbeddingModel(context.env?.EMBEDDING_MODEL);
  }

  async createEmbedding(text: string | null, inputType: EmbedRequestInputType = "document"): Promise<number[]> {
    if (text === null) {
      throw new Error("Text is null");
    }
    const embeddings = await this.createEmbeddings([text], inputType);
    return embeddings[0] ?? [];
  }

  async createEmbeddings(texts: string[], inputType: EmbedRequestInputType = "document"): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const prepared = this._prepareTexts(texts);
    if (this.model.provider === "nomic") {
      return this._createNomicEmbeddings(prepared, inputType);
    }
    return this._createVoyageEmbeddings(prepared, inputType);
  }

  /** Metadata that is stored next to every embedding so vector spaces can be told apart. */
  get modelMetadata(): { embedding_model: string; embedding_dim: number } {
    return { embedding_model: this.model.id, embedding_dim: this.model.dimensions };
  }

  private _prepareTexts(texts: string[]): string[] {
    return texts.map((text) => {
      const result = truncateToModelLimit(text, this.model);
      if (result.truncated) {
        this.context.logger.warn(`Input exceeds the ${this.model.id} token limit and was truncated.`, {
          model: this.model.id,
          maxTokens: this.model.maxTokens,
          originalLength: text.length,
          truncatedLength: result.text.length,
        });
      }
      return result.text;
    });
  }

  private async _createVoyageEmbeddings(texts: string[], inputType: EmbedRequestInputType): Promise<number[][]> {
    const response = await this._voyageClient.embed({
      input: texts,
      model: this.model.id,
      outputDimension: this.model.dimensions,
      inputType,
    });
    if (!response.data) {
      return [];
    }
    return response.data.map((item) => item?.embedding ?? []);
  }

  private async _createNomicEmbeddings(texts: string[], inputType: EmbedRequestInputType): Promise<number[][]> {
    const apiKey = this.context.env?.NOMIC_API_KEY;
    if (!apiKey) {
      throw new Error(`NOMIC_API_KEY is required when EMBEDDING_MODEL is "${this.model.id}".`);
    }
    const response = await fetch(NOMIC_EMBEDDING_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        texts,
        model: this.model.id,
        task_type: inputType === "query" ? "search_query" : "search_document",
        long_text_mode: "truncate",
        max_tokens_per_text: this.model.maxTokens,
      }),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Nomic embedding request failed with status ${response.status}: ${body}`);
    }
    const data = (await response.json()) as NomicEmbeddingResponse;
    return data.embeddings ?? [];
  }
}
