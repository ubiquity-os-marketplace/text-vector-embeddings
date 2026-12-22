import { describe, expect, it, mock } from "bun:test";
import { annotate } from "../src/handlers/annotate";
import { issueDedupe } from "../src/handlers/issue-deduplication";
import type { Context } from "../src/types/index";

const BIZ_DEV_REPO = "business-development";
const MARKETPLACE_ORG = "ubiquity-os-marketplace";
const VECTOR_REPO = "text-vector-embeddings";
const SAMPLE_SIMULATION_TEXT = "Base pay shift simulations should compare quarter steps side-by-side.";
const ANNOTATIONS_TITLE = "Precision Related Annotations";

describe("Deduplication & Annotate issue link hash formatting (#93)", () => {
  it("omits invalid #<number> hash suffix on similar issue links in annotate while keeping comment anchors", async () => {
    let updatedBody = "";
    const mockContext = {
      config: {
        annotateThreshold: 0.6,
        dedupeWarningThreshold: 0.75,
        dedupeMatchThreshold: 0.95,
      },
      logger: {
        info: mock(() => {}),
        warn: mock(() => {}),
        error: mock(() => {}),
        debug: mock(() => {}),
      },
      payload: {
        repository: {
          name: BIZ_DEV_REPO,
          owner: { login: "ubiquity" },
        },
        issue: {
          number: 154,
          node_id: "I_kwDO_issue154",
        },
        comment: {
          id: 999,
          body: "/annotate",
        },
      },
      octokit: {
        rest: {
          issues: {
            listComments: mock(async () => ({
              data: [
                {
                  id: 100,
                  node_id: "IC_kwDO_prev",
                  body: SAMPLE_SIMULATION_TEXT,
                  user: { type: "User", login: "tester" },
                },
                {
                  id: 999,
                  node_id: "IC_kwDO_cmd",
                  body: "/annotate",
                  user: { type: "User", login: "tester" },
                },
              ],
            })),
            updateComment: mock(async (params: { body: string }) => {
              updatedBody = params.body;
              return { data: {} };
            }),
          },
        },
        graphql: mock(async (query: string, vars: { issueNodeId?: string; commentNodeId?: string }) => {
          void query;
          if (vars.issueNodeId) {
            return {
              node: {
                title: "Base Pay Shift: Compensation Simulations",
                url: "https://github.com/ubiquity/business-development/issues/152",
                number: 152,
                body: SAMPLE_SIMULATION_TEXT,
                repository: { name: BIZ_DEV_REPO, owner: { login: "ubiquity" } },
              },
            };
          }
          return {
            node: {
              url: "https://github.com/ubiquity/business-development/issues/152#issuecomment-2721768662",
              body: SAMPLE_SIMULATION_TEXT,
              issue: {
                number: 152,
                repository: { name: BIZ_DEV_REPO, owner: { login: "ubiquity" } },
              },
            },
          };
        }),
      },
      adapters: {
        supabase: {
          comment: {
            findSimilarComments: mock(async () => [{ comment_id: "IC_kwDO_sim", similarity: 0.67 }]),
          },
          issue: {
            findSimilarIssues: mock(async () => [{ issue_id: "I_kwDO_sim", similarity: 0.69 }]),
          },
        },
      },
    } as unknown as Context<"issue_comment.created">;

    await annotate(mockContext, null, "org");

    expect(updatedBody).toContain("[Base Pay Shift: Compensation Simulations](https://www.github.com/ubiquity/business-development/issues/152)");
    expect(updatedBody).not.toContain("/issues/152#152");
    expect(updatedBody).toContain("https://www.github.com/ubiquity/business-development/issues/152#issuecomment-2721768662");
  });

  it("omits invalid #<number> hash suffix in issueDedupe warning footnotes", async () => {
    let updatedBody = "";
    const mockContext = {
      config: {
        dedupeWarningThreshold: 0.75,
        dedupeMatchThreshold: 0.95,
      },
      logger: {
        info: mock(() => {}),
        warn: mock(() => {}),
        error: mock(() => {}),
        debug: mock(() => {}),
      },
      payload: {
        repository: {
          name: VECTOR_REPO,
          owner: { login: MARKETPLACE_ORG },
        },
        issue: {
          number: 93,
          node_id: "I_kwDO_93",
          title: "Deduplication Invalid Hash",
          body: "Look at the footnote link hashes on similar issues.",
          state: "open",
          user: { type: "User", login: "0x4007" },
        },
      },
      octokit: {
        rest: {
          issues: {
            update: mock(async (params: { body: string }) => {
              updatedBody = params.body;
              return { data: {} };
            }),
          },
        },
        graphql: mock(async () => ({
          node: {
            title: ANNOTATIONS_TITLE,
            url: "https://github.com/ubiquity-os-marketplace/text-vector-embeddings/issues/30",
            number: 30,
            body: "Look at the footnote link hashes on similar issues.",
            repository: { name: VECTOR_REPO, owner: { login: MARKETPLACE_ORG } },
          },
        })),
      },
      adapters: {
        supabase: {
          issue: {
            findSimilarIssues: mock(async () => [{ issue_id: "I_kwDO_30", similarity: 0.82 }]),
          },
        },
      },
    } as unknown as Context<"issues.opened">;

    await issueDedupe(mockContext);

    expect(updatedBody).toContain(`[${ANNOTATIONS_TITLE}](https://www.github.com/ubiquity-os-marketplace/text-vector-embeddings/issues/30)`);
    expect(updatedBody).not.toContain("/issues/30#30");
  });

  it("omits invalid #<number> hash suffix in issueDedupe match caution blocks", async () => {
    let updatedBody = "";
    const mockContext = {
      config: {
        dedupeWarningThreshold: 0.75,
        dedupeMatchThreshold: 0.95,
      },
      logger: {
        info: mock(() => {}),
        warn: mock(() => {}),
        error: mock(() => {}),
        debug: mock(() => {}),
      },
      payload: {
        repository: {
          name: VECTOR_REPO,
          owner: { login: MARKETPLACE_ORG },
        },
        issue: {
          number: 93,
          node_id: "I_kwDO_93",
          title: "Deduplication Invalid Hash",
          body: "Look at the caution link hashes on duplicate issues.",
          state: "open",
          user: { type: "User", login: "0x4007" },
        },
      },
      octokit: {
        rest: {
          issues: {
            update: mock(async (params: { body: string }) => {
              updatedBody = params.body;
              return { data: {} };
            }),
          },
        },
        graphql: mock(async () => ({
          node: {
            title: ANNOTATIONS_TITLE,
            url: "https://github.com/ubiquity-os-marketplace/text-vector-embeddings/issues/30",
            number: 30,
            body: "Look at the caution link hashes on duplicate issues.",
            repository: { name: VECTOR_REPO, owner: { login: MARKETPLACE_ORG } },
          },
        })),
      },
      adapters: {
        supabase: {
          issue: {
            findSimilarIssues: mock(async () => [{ issue_id: "I_kwDO_30", similarity: 0.97 }]),
          },
        },
      },
    } as unknown as Context<"issues.opened">;

    await issueDedupe(mockContext);

    expect(updatedBody).toContain(`> - [${ANNOTATIONS_TITLE}](https://www.github.com/ubiquity-os-marketplace/text-vector-embeddings/issues/30)`);
    expect(updatedBody).not.toContain("/issues/30#30");
  });
});
