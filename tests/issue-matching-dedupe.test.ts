import { describe, expect, test } from "bun:test";
import { dedupeSimilarIssues } from "../src/handlers/issue-matching";

type SimilarIssue = Parameters<typeof dedupeSimilarIssues>[0][number];

function makeResult(issue_id: string, similarity: number): SimilarIssue {
  return { issue_id, similarity } as SimilarIssue;
}

describe("dedupeSimilarIssues", () => {
  test("collapses duplicate issue rows to the highest similarity", () => {
    const results = dedupeSimilarIssues([
      makeResult("issue-1", 0.82),
      makeResult("issue-2", 0.9),
      makeResult("issue-1", 0.95),
      makeResult("issue-1", 0.7),
    ]);

    expect(results).toHaveLength(2);
    expect(results.find((result) => result.issue_id === "issue-1")?.similarity).toBe(0.95);
    expect(results.find((result) => result.issue_id === "issue-2")?.similarity).toBe(0.9);
  });

  test("returns an empty array for empty input", () => {
    expect(dedupeSimilarIssues([])).toEqual([]);
  });
});
