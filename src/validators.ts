import * as v from "valibot";

export const urlSchema = v.pipe(
  v.string("Issue URL must be a string"),
  v.url("Issue URL must be a valid URL"),
  v.regex(
    /https:\/\/(www\.)?github\.com\/[^/]+\/[^/]+\/(issues|pull)\/\d+/,
    "Issue URL must be a GitHub issue or pull request URL (e.g., https://github.com/owner/repo/issues/123)"
  )
);

export const querySchema = v.object({
  issueUrls: v.union([v.array(urlSchema), urlSchema]),
  users: v.optional(v.union([v.array(v.string()), v.string()])),
});

export const responseSchema = v.record(
  v.string(),
  v.union([
    v.object({
      matchResultArray: v.record(v.string(), v.array(v.string())),
      similarIssues: v.array(
        v.object({
          id: v.string(),
          issue_id: v.string(),
          similarity: v.number(),
        })
      ),
      sortedContributors: v.array(
        v.object({
          login: v.string(),
          matches: v.array(v.string()),
          maxSimilarity: v.number(),
        })
      ),
    }),
    v.null(),
  ])
);
