import { describe, expect, it } from "bun:test";
import { pickTopDuplicateMatch, type IssueGraphqlResponse } from "../src/handlers/issue-deduplication";

function match(id: string, similarity: string): IssueGraphqlResponse {
  return {
    node: {
      id,
      title: "t",
      number: 1,
      url: "https://github.com/owner/repo/issues/1",
      body: "body",
      repository: { name: "repo", owner: { login: "owner" } },
    },
    similarity,
    mostSimilarSentence: { sentence: "s", similarity: 1, index: 0 },
  };
}

describe("pickTopDuplicateMatch (issue #74 formal deduplication)", () => {
  it("returns the highest-similarity match", () => {
    const top = pickTopDuplicateMatch([match("a", "96"), match("b", "99"), match("c", "97")]);
    expect(top?.node.id).toBe("b");
  });

  it("returns the only match when there is one", () => {
    expect(pickTopDuplicateMatch([match("a", "96")])?.node.id).toBe("a");
  });

  it("returns undefined for an empty list", () => {
    expect(pickTopDuplicateMatch([])).toBeUndefined();
  });
});
