import { stripHtmlComments } from "./markdown-comments";

export const MIN_ISSUE_MARKDOWN_LENGTH = 32;
export const MIN_COMMENT_MARKDOWN_LENGTH = 64;

export function cleanMarkdown(markdown: string | null): string {
  if (!markdown) {
    return "";
  }
  return stripHtmlComments(markdown).trim();
}

export function isTooShort(content: string, minLength: number): boolean {
  return content.length < minLength;
}

/**
 * Whether private-repository content must be redacted before storage
 * (issue #23). The `redactPrivateRepoComments` switch defaults to
 * redacting; an unset value therefore also redacts.
 */
export function shouldRedactPrivate(isPrivate: boolean, redactPrivateRepoComments: boolean | undefined): boolean {
  return isPrivate && redactPrivateRepoComments !== false;
}
