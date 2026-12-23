import { EmbedRequestInputType } from "voyageai/api/types/EmbedRequestInputType.js";
import { Context } from "../../../types/index";

const NOMIC_EMBED_MODEL = "nomic-embed-text-v1.5";
const NOMIC_API = "https://api.nomic.ai/v1/embeddings";

/**
 * Nomic Embed v1.5 embeddings (~86.2% top-5 retrieval accuracy on the
 * benchmark in #111), used alongside the Voyage model when
 * EMBEDDING_PROVIDER is set to "nomic".
 */
export class NomicEmbedding {
  protected context: Context;

  constructor(context: Context) {
    this.context = context;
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
    const response = await fetch(NOMIC_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.context.env.NOMICS_API_KEY ?? ""}`,
      },
      body: JSON.stringify({ model: NOMIC_EMBED_MODEL, input: texts, input_type: inputType }),
    });
    if (!response.ok) {
      this.context.logger.warn("Nomic embeddings request failed.", { status: response.status });
      return [];
    }
    const json = (await response.json()) as { data?: { embedding?: number[] }[] };
    return (json.data ?? []).map((item) => item?.embedding ?? []);
  }
}