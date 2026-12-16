import { describe, expect, it } from "bun:test";
import { findDuplicateMatchmakingComments } from "../src/handlers/issue-matching";

const MARKER = ">[!NOTE]\n>The following contributors may be suitable for this task:";
const BOT = "bot";
const T1 = "2026-01-01T00:01:00Z";
const T2 = "2026-01-01T00:02:00Z";
const T3 = "2026-01-01T00:03:00Z";

function comment(id: number, login: string, createdAt: string, body = MARKER) {
  return { id, body, user: { login }, created_at: createdAt };
}

describe("findDuplicateMatchmakingComments (issue #94)", () => {
  it("keeps the earliest bot comment and returns later duplicates", () => {
    const duplicates = findDuplicateMatchmakingComments([comment(3, BOT, T3), comment(1, BOT, T1), comment(2, BOT, T2)], BOT);
    expect(duplicates).toEqual([2, 3]);
  });

  it("returns nothing for a single matchmaking comment", () => {
    expect(findDuplicateMatchmakingComments([comment(1, BOT, T1)], BOT)).toEqual([]);
  });

  it("ignores comments by other authors even with the marker", () => {
    const duplicates = findDuplicateMatchmakingComments([comment(1, "human", T1), comment(2, BOT, T2), comment(3, BOT, T3)], BOT);
    expect(duplicates).toEqual([3]);
  });

  it("ignores bot comments without the matchmaking marker", () => {
    const duplicates = findDuplicateMatchmakingComments([comment(1, BOT, T1), comment(2, BOT, T2, "unrelated comment"), comment(3, BOT, T3)], BOT);
    expect(duplicates).toEqual([3]);
  });

  it("returns nothing for an empty list", () => {
    expect(findDuplicateMatchmakingComments([], BOT)).toEqual([]);
  });
});
