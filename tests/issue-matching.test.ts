import { describe, expect, it, mock } from "bun:test";
import { Logs } from "@ubiquity-os/ubiquity-os-logger";
import type { IssueSimilaritySearchResult } from "../src/adapters/supabase/helpers/issues";
import { issueMatching, issueMatchingWithComment } from "../src/handlers/issue-matching";
import type { Context } from "../src/types/index";

const SIMILAR_ISSUE_URL = "https://github.com/ubiquity/test-repo/issues/1";
const RECOMMENDATION_COMMENT = [
  ">[!NOTE]",
  ">The following contributors may be suitable for this task:",
  ">### [contributor1](https://www.github.com/contributor1)",
  "> `90% Match` [ubiquity/test-repo#1](https://www.github.com/ubiquity/test-repo/issues/1)",
].join("\n");

type IssueComment = { id: number; body: string };

type GraphqlNode = {
  node: {
    title: string;
    url: string;
    state: string;
    stateReason: string;
    closed: boolean;
    repository: { owner: { login: string }; name: string };
    assignees: { nodes: Array<{ login: string; url: string }> };
  };
};

function completedIssueNode(url: string, assignees: string[]): GraphqlNode {
  return {
    node: {
      title: "Similar issue",
      url,
      state: "closed",
      stateReason: "COMPLETED",
      closed: true,
      repository: { owner: { login: "ubiquity" }, name: "test-repo" },
      assignees: { nodes: assignees.map((login) => ({ login, url: `https://github.com/${login}` })) },
    },
  };
}

function openIssueNode(url: string): GraphqlNode {
  const node = completedIssueNode(url, ["contributor1"]);
  node.node.state = "open";
  node.node.closed = false;
  node.node.stateReason = "";
  return node;
}

function createHarness(options: {
  similarIssues?: IssueSimilaritySearchResult[];
  nodes?: Record<string, GraphqlNode>;
  initialComments?: IssueComment[];
  /** Simulates another plugin run posting the same comment right before this run does. */
  onBeforeCreate?: (comments: IssueComment[], nextId: () => number) => void;
}) {
  const comments: IssueComment[] = [...(options.initialComments ?? [])];
  let lastId = comments.reduce((max, comment) => Math.max(max, comment.id), 0);

  function nextId() {
    return ++lastId;
  }

  const octokit = {
    paginate: mock(async () => comments.map((comment) => ({ ...comment }))),
    rest: {
      issues: {
        listComments: mock(async () => ({ data: comments })),
        createComment: mock(async (params: { body: string }) => {
          options.onBeforeCreate?.(comments, nextId);
          const comment = { id: nextId(), body: params.body };
          comments.push(comment);
          return { data: comment };
        }),
        updateComment: mock(async (params: { comment_id: number; body: string }) => {
          const comment = comments.find((item) => item.id === params.comment_id);
          if (!comment) {
            throw new Error(`Comment ${params.comment_id} not found`);
          }
          comment.body = params.body;
          return { data: comment };
        }),
        deleteComment: mock(async (params: { comment_id: number }) => {
          const index = comments.findIndex((item) => item.id === params.comment_id);
          if (index === -1) {
            throw new Error(`Comment ${params.comment_id} not found`);
          }
          comments.splice(index, 1);
          return { status: 204 };
        }),
      },
    },
    graphql: mock(async (query: string, params: { issueNodeId: string }) => {
      void query;
      return options.nodes?.[params.issueNodeId] ?? { node: null };
    }),
  };

  const context = {
    eventName: "issues.opened",
    command: null,
    authToken: "",
    commentHandler: {},
    payload: {
      issue: {
        node_id: "CURRENT",
        number: 42,
        title: "Current issue",
        body: "Current issue body",
        user: { login: "author", id: 1, type: "User" },
      },
      repository: { name: "test-repo", owner: { login: "ubiquity" }, private: false },
    },
    config: { jobMatchingThreshold: 0.5, demoFlag: false },
    logger: new Logs("debug"),
    env: {},
    octokit,
    adapters: {
      supabase: {
        issue: {
          findSimilarIssuesToMatch: mock(async () => options.similarIssues ?? []),
        },
      },
    },
  } as unknown as Context<"issues.opened">;

  return { context, comments, octokit };
}

describe("issueMatching uniqueness", () => {
  it("returns a single match per issue and per contributor when the similarity search contains duplicates", async () => {
    const { context, octokit } = createHarness({
      similarIssues: [
        { id: "1", issue_id: "A", similarity: 0.9 },
        { id: "2", issue_id: "A", similarity: 0.8 },
        { id: "3", issue_id: "B", similarity: 0.5 },
      ],
      nodes: {
        // The same assignee is returned twice for issue A.
        A: completedIssueNode(SIMILAR_ISSUE_URL, ["contributor1", "contributor1"]),
        B: completedIssueNode("https://github.com/ubiquity/test-repo/issues/2", ["contributor1"]),
      },
    });

    const result = await issueMatching(context);

    expect(result).not.toBeNull();
    // The duplicated row is fetched and reported only once.
    expect(octokit.graphql).toHaveBeenCalledTimes(2);
    expect(result?.similarIssues.map((issue) => issue.issue_id)).toEqual(["A", "B"]);
    expect(result?.similarIssues[0].similarity).toBe(0.9);

    const matches = result?.matchResultArray.get("contributor1") ?? [];
    expect(matches).toEqual([
      "> `90% Match` [ubiquity/test-repo#1](https://www.github.com/ubiquity/test-repo/issues/1)",
      "> `50% Match` [ubiquity/test-repo#2](https://www.github.com/ubiquity/test-repo/issues/2)",
    ]);
    expect(new Set(matches).size).toBe(matches.length);
    expect(result?.sortedContributors).toHaveLength(1);
    expect(result?.sortedContributors[0].maxSimilarity).toBe(90);
  });
});

describe("issueMatchingWithComment deduplication", () => {
  it("keeps a single recommendation comment when duplicates already exist", async () => {
    const { context, comments, octokit } = createHarness({
      similarIssues: [{ id: "1", issue_id: "A", similarity: 0.9 }],
      nodes: { A: completedIssueNode(SIMILAR_ISSUE_URL, ["contributor1"]) },
      initialComments: [
        { id: 1, body: RECOMMENDATION_COMMENT },
        { id: 2, body: RECOMMENDATION_COMMENT },
        { id: 3, body: "An unrelated comment" },
      ],
    });

    await issueMatchingWithComment(context);

    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
    expect(octokit.rest.issues.updateComment).toHaveBeenCalledTimes(1);
    expect(octokit.rest.issues.updateComment.mock.calls[0][0]).toMatchObject({ comment_id: 1 });
    expect(octokit.rest.issues.deleteComment).toHaveBeenCalledTimes(1);
    expect(octokit.rest.issues.deleteComment.mock.calls[0][0]).toMatchObject({ comment_id: 2 });
    expect(comments.map((comment) => comment.id)).toEqual([1, 3]);
    expect(comments[0].body).toContain("contributor1");
  });

  it("removes the comment posted concurrently by another event run", async () => {
    const { context, comments, octokit } = createHarness({
      similarIssues: [{ id: "1", issue_id: "A", similarity: 0.9 }],
      nodes: { A: completedIssueNode(SIMILAR_ISSUE_URL, ["contributor1"]) },
      // `issues.opened` and `issues.labeled` are delivered at the same time when an issue is created with labels.
      onBeforeCreate: (existingComments, nextId) => {
        existingComments.push({ id: nextId(), body: RECOMMENDATION_COMMENT });
      },
    });

    await issueMatchingWithComment(context);

    expect(octokit.rest.issues.createComment).toHaveBeenCalledTimes(1);
    expect(comments).toHaveLength(1);
    expect(comments[0].body).toContain("The following contributors may be suitable for this task:");
    expect(octokit.rest.issues.deleteComment).toHaveBeenCalledTimes(1);
  });

  it("deletes every recommendation comment when no contributor is found", async () => {
    const { context, comments, octokit } = createHarness({
      // Similar issues exist but none of them is completed, so there is nothing to recommend.
      similarIssues: [{ id: "1", issue_id: "A", similarity: 0.9 }],
      nodes: { A: openIssueNode(SIMILAR_ISSUE_URL) },
      initialComments: [
        { id: 1, body: RECOMMENDATION_COMMENT },
        { id: 2, body: RECOMMENDATION_COMMENT },
        { id: 3, body: "An unrelated comment" },
      ],
    });

    await issueMatchingWithComment(context);

    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
    expect(octokit.rest.issues.updateComment).not.toHaveBeenCalled();
    expect(octokit.rest.issues.deleteComment).toHaveBeenCalledTimes(2);
    expect(comments.map((comment) => comment.id)).toEqual([3]);
  });

  it("does not fail when a concurrent run already removed the duplicate comment", async () => {
    const { context, comments, octokit } = createHarness({
      similarIssues: [{ id: "1", issue_id: "A", similarity: 0.9 }],
      nodes: { A: completedIssueNode(SIMILAR_ISSUE_URL, ["contributor1"]) },
      initialComments: [{ id: 1, body: RECOMMENDATION_COMMENT }],
    });
    // The listing is stale: the other run already deleted the duplicate it saw.
    octokit.paginate.mockImplementation(async () => [
      { id: 1, body: RECOMMENDATION_COMMENT },
      { id: 2, body: RECOMMENDATION_COMMENT },
    ]);

    await issueMatchingWithComment(context);

    expect(octokit.rest.issues.updateComment).toHaveBeenCalledTimes(1);
    expect(octokit.rest.issues.updateComment.mock.calls[0][0]).toMatchObject({ comment_id: 1 });
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
    expect(comments.map((comment) => comment.id)).toEqual([1]);
  });
});
