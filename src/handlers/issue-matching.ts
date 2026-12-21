import { IssueSimilaritySearchResult } from "../adapters/supabase/helpers/issues";
import { Context } from "../types/index";

export interface IssueGraphqlResponse {
  node: {
    title: string;
    url: string;
    state: string;
    stateReason: string;
    closed: boolean;
    repository: {
      owner: {
        login: string;
      };
      name: string;
    };
    assignees: {
      nodes: Array<{
        login: string;
        url: string;
      }>;
    };
  };
  similarity: number;
}

type IssueNodeResponse = IssueGraphqlResponse | { node: null };

type IssueCommentSummary = {
  id: number;
  body?: string | null;
};

const COMMENT_START = ">The following contributors may be suitable for this task:";
/**
 * Marker used to recognize the recommendation comments posted by this plugin,
 * including the ones posted by previous versions.
 */
const RECOMMENDATION_COMMENT_MARKER = ">[!NOTE]" + "\n" + COMMENT_START;

type IssueMatchingContext = Context<"issues.opened" | "issues.edited" | "issues.labeled">;

function hasIssueNode(response: IssueNodeResponse): response is IssueGraphqlResponse {
  return response.node !== null;
}

function isRecommendationComment(comment: IssueCommentSummary): boolean {
  return typeof comment.body === "string" && comment.body.includes(RECOMMENDATION_COMMENT_MARKER);
}

/**
 * Lists every recommendation comment already posted on the issue, oldest first.
 * Ordering by id makes concurrent runs converge on the same canonical comment.
 */
async function listRecommendationComments(context: IssueMatchingContext): Promise<IssueCommentSummary[]> {
  const { octokit, payload } = context;
  const comments = (await octokit.paginate(octokit.rest.issues.listComments, {
    owner: payload.repository.owner.login,
    repo: payload.repository.name,
    issue_number: payload.issue.number,
  })) as IssueCommentSummary[];

  return comments.filter(isRecommendationComment).sort((a, b) => a.id - b.id);
}

async function deleteRecommendationComments(context: IssueMatchingContext, comments: IssueCommentSummary[]): Promise<void> {
  const { octokit, payload, logger } = context;

  for (const comment of comments) {
    try {
      await octokit.rest.issues.deleteComment({
        owner: payload.repository.owner.login,
        repo: payload.repository.name,
        comment_id: comment.id,
      });
    } catch (error) {
      // A concurrent run may have deleted the very same comment already.
      const errorInfo = error instanceof Error ? error : { stack: String(error) };
      logger.warn(`Failed to delete duplicate recommendation comment ${comment.id}`, { error: errorInfo });
    }
  }
}

/**
 * Keeps a single recommendation comment: the oldest one is updated with the latest
 * recommendations and every other one is removed.
 */
async function reconcileRecommendationComments(context: IssueMatchingContext, comments: IssueCommentSummary[], body: string): Promise<void> {
  const { octokit, payload, logger } = context;
  const [canonical, ...duplicates] = comments;

  if (!canonical) {
    return;
  }

  await octokit.rest.issues.updateComment({
    owner: payload.repository.owner.login,
    repo: payload.repository.name,
    comment_id: canonical.id,
    body,
  });

  if (duplicates.length > 0) {
    logger.info(`Removing ${duplicates.length} duplicate recommendation comment(s)`, { duplicates: duplicates.map((comment) => comment.id) });
    await deleteRecommendationComments(context, duplicates);
  }
}

export async function issueMatchingWithComment(context: IssueMatchingContext) {
  const { logger, octokit, payload } = context;

  const result = await issueMatching(context);

  if (!result) {
    return;
  }

  const { matchResultArray, sortedContributors } = result;

  // Fetch if any previous comment exists
  const existingComments = await listRecommendationComments(context);

  if (matchResultArray.size === 0) {
    // If the comment(s) already exist, delete them
    await deleteRecommendationComments(context, existingComments);
    logger.debug("No suitable contributors found");
    return;
  }

  // Use alwaysRecommend if specified
  const numToShow = context.config.alwaysRecommend || 3;
  const limitedContributors = new Map(sortedContributors.slice(0, numToShow).map(({ login, matches }) => [login, matches]));

  const comment = commentBuilder(limitedContributors);

  logger.debug("Comment to be added", { comment });

  if (existingComments.length > 0) {
    await reconcileRecommendationComments(context, existingComments, comment);
    return;
  }

  await octokit.rest.issues.createComment({
    owner: payload.repository.owner.login,
    repo: payload.repository.name,
    issue_number: payload.issue.number,
    body: comment,
  });

  // Creating an issue with labels fires `issues.opened` and one `issues.labeled` event per label.
  // Those runs are concurrent, so another run may have posted the same comment in the meantime.
  const commentsAfterCreate = await listRecommendationComments(context);
  if (commentsAfterCreate.length > 1) {
    await reconcileRecommendationComments(context, commentsAfterCreate, comment);
  }
}

type IssueMatchingEvents = "issues.opened" | "issues.edited" | "issues.labeled" | "issue_comment.created";

/**
 * Checks if the current issue is a duplicate of an existing issue.
 * If a similar completed issue is found, it will add a comment to the issue with the assignee(s) of the similar issue.
 * @param context The context object
 **/
export async function issueMatching(context: Context<IssueMatchingEvents>) {
  return issueMatchingInternal(context, {});
}

export async function issueMatchingForUsers(context: Context<IssueMatchingEvents>, users: string[]) {
  const uniqueUsers = Array.from(new Set(users.map((u) => u.trim()).filter(Boolean)));
  return issueMatchingInternal(context, {
    allowedLogins: new Set(uniqueUsers),
    ensureLogins: uniqueUsers,
    forceThresholdZero: true,
    topK: 50,
    includeNonCompleted: true,
  });
}

type IssueMatchingInternalOptions = {
  allowedLogins?: Set<string>;
  ensureLogins?: string[];
  forceThresholdZero?: boolean;
  topK?: number;
  includeNonCompleted?: boolean;
};

/**
 * The similarity search may return the same issue more than once, which would make the same
 * contributor show up multiple times with identical matches. Keeps the highest scoring row per issue.
 */
function dedupeSimilarIssues(similarIssues: IssueSimilaritySearchResult[]): IssueSimilaritySearchResult[] {
  const indexByIssueId = new Map<string, number>();
  const uniqueIssues: IssueSimilaritySearchResult[] = [];

  for (const similarIssue of similarIssues) {
    const issueId = similarIssue.issue_id;
    if (!issueId) {
      uniqueIssues.push(similarIssue);
      continue;
    }
    const existingIndex = indexByIssueId.get(issueId);
    if (existingIndex === undefined) {
      indexByIssueId.set(issueId, uniqueIssues.length);
      uniqueIssues.push(similarIssue);
    } else if (similarIssue.similarity > uniqueIssues[existingIndex].similarity) {
      uniqueIssues[existingIndex] = similarIssue;
    }
  }

  return uniqueIssues;
}

async function issueMatchingInternal(context: Context<IssueMatchingEvents>, options: IssueMatchingInternalOptions) {
  const {
    logger,
    adapters: { supabase },
    payload,
  } = context;
  const issue = payload.issue;
  const authorType = issue.user?.type;
  const isHumanAuthor = authorType === "User";
  if (!isHumanAuthor) {
    logger.debug("Skipping issue matching for non-human author.", {
      author: issue.user?.login,
      type: authorType,
      issue: issue.number,
    });
    return null;
  }
  const issueContent = issue.body + issue.title;
  const matchResultArray: Map<string, Array<string>> = new Map();

  // If alwaysRecommend is enabled, use a lower threshold to ensure we get enough recommendations
  const threshold =
    options.forceThresholdZero || (context.config.alwaysRecommend && context.config.alwaysRecommend > 0) ? 0 : context.config.jobMatchingThreshold;

  const similarIssuesResult = await supabase.issue.findSimilarIssuesToMatch({
    markdown: issueContent,
    threshold: threshold,
    currentId: issue.node_id,
    topK: options.topK,
  });
  const similarIssues = similarIssuesResult ? dedupeSimilarIssues(similarIssuesResult) : similarIssuesResult;

  if (similarIssues && similarIssues.length > 0) {
    similarIssues.sort((a: IssueSimilaritySearchResult, b: IssueSimilaritySearchResult) => b.similarity - a.similarity); // Sort by similarity
    const fetchPromises = similarIssues.map(async (issue: IssueSimilaritySearchResult) => {
      try {
        const issueObject: IssueNodeResponse = await context.octokit.graphql(
          /* GraphQL */
          `
            query ($issueNodeId: ID!) {
              node(id: $issueNodeId) {
                ... on Issue {
                  title
                  url
                  state
                  repository {
                    name
                    owner {
                      login
                    }
                  }
                  stateReason
                  closed
                  assignees(first: 10) {
                    nodes {
                      login
                      url
                    }
                  }
                }
              }
            }
          `,
          { issueNodeId: issue.issue_id }
        );
        if (!hasIssueNode(issueObject)) {
          context.logger.warn("Skipping non-issue node in recommendations.", { issueNodeId: issue.issue_id });
          return null;
        }
        issueObject.similarity = issue.similarity;
        return issueObject;
      } catch (error) {
        context.logger.error(`Failed to fetch issue ${issue.issue_id}: ${error}`, { issue });
        return null;
      }
    });
    const issueList = await Promise.allSettled(fetchPromises);

    logger.debug("Fetched similar issues", { issueList });
    issueList.forEach((issuePromise: PromiseSettledResult<IssueGraphqlResponse | null>) => {
      if (!issuePromise || issuePromise.status === "rejected" || !issuePromise.value) {
        return;
      }
      const issue = issuePromise.value as IssueGraphqlResponse;
      const hasAssignees = issue.node.assignees.nodes.length > 0;
      const isCompletedWithAssignees = issue.node.closed && issue.node.stateReason === "COMPLETED" && hasAssignees;
      const isEligible = options.includeNonCompleted ? hasAssignees : isCompletedWithAssignees;

      if (isEligible) {
        const assignees = issue.node.assignees.nodes;
        assignees.forEach((assignee: { login: string; url: string }) => {
          if (options.allowedLogins && !options.allowedLogins.has(assignee.login)) {
            return;
          }
          const similarityPercentage = Math.round(issue.similarity * 100);
          const issueLink = issue.node.url.replace(/https?:\/\/github.com/, "https://www.github.com");
          const match = `> \`${similarityPercentage}% Match\` [${issue.node.repository.owner.login}/${issue.node.repository.name}#${issue.node.url.split("/").pop()}](${issueLink})`;
          const existingMatches = matchResultArray.get(assignee.login);
          if (!existingMatches) {
            matchResultArray.set(assignee.login, [match]);
          } else if (!existingMatches.includes(match)) {
            // Never repeat an identical match, e.g. when an assignee is listed twice on an issue
            existingMatches.push(match);
          }
        });
      }
    });

    if (options.ensureLogins) {
      for (const login of options.ensureLogins) {
        if (!matchResultArray.has(login)) {
          matchResultArray.set(login, []);
        }
      }
    }

    logger.debug("Matched issues", { matchResultArray, length: matchResultArray.size });

    // Convert Map to array and sort by highest similarity
    const sortedContributors = Array.from(matchResultArray.entries())
      .map(([login, matches]) => ({
        login,
        matches,
        maxSimilarity: matches.length ? Math.max(...matches.map((match) => parseInt(match.match(/`(\d+)% Match`/)?.[1] || "0"))) : 0,
      }))
      .sort((a, b) => b.maxSimilarity - a.maxSimilarity);

    logger.debug("Sorted contributors", { sortedContributors });
    return { matchResultArray, similarIssues, sortedContributors };
  }

  if (options.ensureLogins && options.ensureLogins.length > 0) {
    for (const login of options.ensureLogins) {
      if (!matchResultArray.has(login)) {
        matchResultArray.set(login, []);
      }
    }
    const sortedContributors = Array.from(matchResultArray.entries())
      .map(([login, matches]) => ({
        login,
        matches,
        maxSimilarity: 0,
      }))
      .sort((a, b) => b.maxSimilarity - a.maxSimilarity);
    return { matchResultArray, similarIssues: [], sortedContributors };
  }

  logger.info(`Exiting issueMatching handler!`, { similarIssues: similarIssues || "No similar issues found" });

  return null;
}

/**
 * Builds the comment to be added to the issue
 * @param matchResultArray The array of issues to be matched
 * @returns The comment to be added to the issue
 */
function commentBuilder(matchResultArray: Map<string, Array<string>>): string {
  const commentLines: string[] = [">[!NOTE]", ">The following contributors may be suitable for this task:"];
  matchResultArray.forEach((issues: Array<string>, assignee: string) => {
    commentLines.push(`>### [${assignee}](https://www.github.com/${assignee})`);
    issues.forEach((issue: string) => {
      commentLines.push(issue);
    });
  });
  return commentLines.join("\n");
}
