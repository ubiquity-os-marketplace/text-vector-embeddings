import { describe, expect, it, mock } from "bun:test";
import { Logs } from "@ubiquity-os/ubiquity-os-logger";
import { issueMatchingWithComment } from "../src/handlers/issue-matching";
import type { Context } from "../src/types/index";

type StoredComment = { id: number; body: string };

const MATCHMAKING_BODY = [
  ">[!NOTE]",
  ">The following contributors may be suitable for this task:",
  ">### [contributor1](https://www.github.com/contributor1)",
  "> `95% Match` [acme/widgets#9](https://www.github.com/acme/widgets/issues/9)",
].join("\n");

function createGate(participants: number) {
  let arrived = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    async arriveAndWait() {
      arrived += 1;
      if (arrived >= participants) {
        release();
      }
      await gate;
    },
  };
}

function createMatchingContext(options: {
  comments: StoredComment[];
  listComments: (comments: StoredComment[]) => Promise<StoredComment[]>;
  createComment?: (body: string, comments: StoredComment[]) => Promise<{ data: { id: number } } | undefined>;
  updateComment?: (commentId: number, body: string, comments: StoredComment[]) => Promise<void>;
  deleteComment?: (commentId: number, comments: StoredComment[]) => Promise<void>;
  similarIssues?: Array<{ id: string; issue_id: string; similarity: number }>;
  assignees?: Array<{ login: string; url: string }>;
}) {
  const listComments = mock(async () => ({ data: await options.listComments(options.comments) }));
  const createComment =
    options.createComment ??
    (async (body: string, comments: StoredComment[]) => {
      const id = Math.max(0, ...comments.map((comment) => comment.id)) + 1;
      comments.push({ id, body });
      return { data: { id } };
    });
  const updateComment =
    options.updateComment ??
    (async (commentId: number, body: string, comments: StoredComment[]) => {
      const comment = comments.find((item) => item.id === commentId);
      if (!comment) {
        throw Object.assign(new Error("Not found"), { status: 404 });
      }
      comment.body = body;
    });
  const deleteComment =
    options.deleteComment ??
    (async (commentId: number, comments: StoredComment[]) => {
      const index = comments.findIndex((item) => item.id === commentId);
      if (index === -1) {
        throw Object.assign(new Error("Not found"), { status: 404 });
      }
      comments.splice(index, 1);
    });

  const createCommentMock = mock(async (params: { body: string }) => createComment(params.body, options.comments));
  const updateCommentMock = mock(async (params: { comment_id: number; body: string }) => updateComment(params.comment_id, params.body, options.comments));
  const deleteCommentMock = mock(async (params: { comment_id: number }) => deleteComment(params.comment_id, options.comments));

  const octokit = {
    paginate: mock(async (method: (params: unknown) => Promise<{ data: StoredComment[] }>, params: unknown) => {
      const response = await method(params);
      return response.data;
    }),
    rest: {
      issues: {
        listComments,
        createComment: createCommentMock,
        updateComment: updateCommentMock,
        deleteComment: deleteCommentMock,
      },
    },
    graphql: mock(async () => ({
      node: {
        title: "Similar Issue",
        url: "https://github.com/acme/widgets/issues/9",
        state: "closed",
        stateReason: "COMPLETED",
        closed: true,
        repository: { owner: { login: "acme" }, name: "widgets" },
        assignees: { nodes: options.assignees ?? [{ login: "contributor1", url: "https://github.com/contributor1" }] },
      },
    })),
  };

  const context = {
    eventName: "issues.opened",
    command: null,
    payload: {
      issue: {
        node_id: "issue-1",
        number: 1,
        title: "Test issue",
        body: "Test body",
        user: { login: "alice", id: 1, type: "User" },
      },
      repository: {
        name: "widgets",
        owner: { login: "acme" },
        private: false,
      },
    },
    config: {
      jobMatchingThreshold: 0.75,
      dedupeWarningThreshold: 0.75,
      dedupeMatchThreshold: 0.95,
      annotateThreshold: 0.65,
      demoFlag: false,
    },
    logger: new Logs("debug"),
    env: {},
    octokit,
    adapters: {
      supabase: {
        issue: {
          findSimilarIssuesToMatch: mock(async () => options.similarIssues ?? [{ id: "sim-1", issue_id: "sim-node", similarity: 0.95 }]),
        },
      },
    },
  } as unknown as Context<"issues.opened">;

  return { context, createCommentMock, updateCommentMock, deleteCommentMock, listComments, octokit };
}

describe("issueMatchingWithComment comment synchronization", () => {
  it("collapses comments created by concurrent invocations into one comment", async () => {
    const comments: StoredComment[] = [];
    const listGate = createGate(2);
    const createBarrier = createGate(2);
    let initialListCalls = 0;

    const { context } = createMatchingContext({
      comments,
      async listComments(currentComments) {
        const snapshot = currentComments.slice();
        if (++initialListCalls <= 2) {
          await listGate.arriveAndWait();
        }
        return snapshot;
      },
      async createComment(body, currentComments) {
        await createBarrier.arriveAndWait();
        const id = Math.max(0, ...currentComments.map((comment) => comment.id)) + 1;
        currentComments.push({ id, body });
        return { data: { id } };
      },
    });

    await Promise.all([issueMatchingWithComment(context), issueMatchingWithComment(context)]);

    expect(comments.length).toBe(1);
    expect(comments[0].body).toBe(MATCHMAKING_BODY);
  });

  it("updates the oldest matchmaking comment and removes existing duplicates", async () => {
    const comments: StoredComment[] = [
      { id: 10, body: MATCHMAKING_BODY.replace("95% Match", "10% Match") },
      { id: 11, body: MATCHMAKING_BODY.replace("95% Match", "20% Match") },
      { id: 12, body: "regular discussion comment" },
    ];
    const { context, createCommentMock, updateCommentMock, deleteCommentMock } = createMatchingContext({
      comments,
      listComments: async (currentComments) => currentComments.slice(),
    });

    await issueMatchingWithComment(context);

    expect(createCommentMock).not.toHaveBeenCalled();
    expect(updateCommentMock).toHaveBeenCalledTimes(1);
    expect(updateCommentMock.mock.calls[0][0]).toMatchObject({ comment_id: 10, body: MATCHMAKING_BODY });
    expect(deleteCommentMock).toHaveBeenCalledTimes(1);
    expect(deleteCommentMock.mock.calls[0][0]).toMatchObject({ comment_id: 11 });
    expect(comments.map((comment) => comment.id)).toEqual([10, 12]);
    expect(comments[0].body).toBe(MATCHMAKING_BODY);
  });

  it("removes all matchmaking comments when no contributors remain", async () => {
    const comments: StoredComment[] = [
      { id: 20, body: MATCHMAKING_BODY },
      { id: 21, body: MATCHMAKING_BODY },
      { id: 22, body: "regular discussion comment" },
    ];
    const { context, deleteCommentMock } = createMatchingContext({
      comments,
      listComments: async (currentComments) => currentComments.slice(),
      assignees: [],
    });

    await issueMatchingWithComment(context);

    expect(deleteCommentMock).toHaveBeenCalledTimes(2);
    expect(comments.map((comment) => comment.id)).toEqual([22]);
  });
});
