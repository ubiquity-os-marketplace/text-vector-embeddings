import { describe, expect, it } from "bun:test";
import { SupabaseClient } from "@supabase/supabase-js";
import { Comment, CommentData } from "../src/adapters/supabase/helpers/comment";
import { Context } from "../src/types/context";
import { shouldRedactPrivateRepoComments } from "../src/utils/privacy";

describe("shouldRedactPrivateRepoComments", () => {
  it("redacts private content only when the switch is enabled", () => {
    expect(shouldRedactPrivateRepoComments(true, true)).toBe(true);
  });

  it("captures private content when the switch is disabled", () => {
    expect(shouldRedactPrivateRepoComments(true, false)).toBe(false);
  });

  it("captures private content when the switch is not configured", () => {
    expect(shouldRedactPrivateRepoComments(true, undefined)).toBe(false);
  });

  it("never redacts public content", () => {
    expect(shouldRedactPrivateRepoComments(false, true)).toBe(false);
    expect(shouldRedactPrivateRepoComments(false, false)).toBe(false);
    expect(shouldRedactPrivateRepoComments(false, undefined)).toBe(false);
  });
});

const LONG_MARKDOWN = "This is a sufficiently long comment body that passes the minimum length checks for storage and embedding.";

function createMockSupabase(inserted: Record<string, unknown>[]) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    in: () => Promise.resolve({ data: [], error: null }),
    insert: (rows: Record<string, unknown>[]) => {
      inserted.push(...rows);
      return Promise.resolve({ data: rows, error: null });
    },
  };
  return { from: () => builder } as unknown as SupabaseClient;
}

function createMockContext(redactPrivateRepoComments: boolean | undefined, onEmbed: () => void) {
  return {
    config: { redactPrivateRepoComments },
    logger: {
      debug: () => undefined,
      info: () => undefined,
      ok: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    adapters: {
      voyage: {
        embedding: {
          createEmbedding: async () => {
            onEmbed();
            return [0.1, 0.2, 0.3];
          },
        },
      },
    },
  } as unknown as Context;
}

function commentData(isPrivate: boolean): CommentData {
  return {
    markdown: LONG_MARKDOWN,
    id: "comment-node-1",
    author_id: 42,
    payload: { body: LONG_MARKDOWN },
    isPrivate,
    issue_id: "issue-node-1",
  };
}

describe("Comment storage with the redact switch", () => {
  it("stores markdown, payload and embedding for a private comment by default", async () => {
    const inserted: Record<string, unknown>[] = [];
    let embedCalls = 0;
    const comment = new Comment(
      createMockSupabase(inserted),
      createMockContext(undefined, () => embedCalls++)
    );
    await comment.createComment(commentData(true));
    expect(inserted).toHaveLength(1);
    expect(inserted[0].markdown).toBe(LONG_MARKDOWN);
    expect(inserted[0].payload).toEqual({ body: LONG_MARKDOWN });
    expect(inserted[0].embedding).toBe(JSON.stringify([0.1, 0.2, 0.3]));
    expect(embedCalls).toBe(1);
  });

  it("redacts a private comment when the switch is enabled", async () => {
    const inserted: Record<string, unknown>[] = [];
    let embedCalls = 0;
    const comment = new Comment(
      createMockSupabase(inserted),
      createMockContext(true, () => embedCalls++)
    );
    await comment.createComment(commentData(true));
    expect(inserted).toHaveLength(1);
    expect(inserted[0].markdown).toBeNull();
    expect(inserted[0].payload).toBeNull();
    expect(inserted[0].embedding).toBeNull();
    expect(embedCalls).toBe(0);
  });

  it("stores a public comment even when the switch is enabled", async () => {
    const inserted: Record<string, unknown>[] = [];
    let embedCalls = 0;
    const comment = new Comment(
      createMockSupabase(inserted),
      createMockContext(true, () => embedCalls++)
    );
    await comment.createComment(commentData(false));
    expect(inserted).toHaveLength(1);
    expect(inserted[0].markdown).toBe(LONG_MARKDOWN);
    expect(inserted[0].payload).toEqual({ body: LONG_MARKDOWN });
    expect(inserted[0].embedding).toBe(JSON.stringify([0.1, 0.2, 0.3]));
    expect(embedCalls).toBe(1);
  });
});
