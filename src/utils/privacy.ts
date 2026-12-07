/**
 * Decides whether content coming from a repository must be redacted before
 * it is persisted to the vector store.
 *
 * Redaction only ever applies to private repositories, and only when the
 * `redactPrivateRepoComments` plugin setting is explicitly enabled. By
 * default (setting omitted or false) everything is captured, including
 * content from private repositories.
 */
export function shouldRedactPrivateRepoComments(isPrivate: boolean, redactPrivateRepoComments: boolean | undefined): boolean {
  return isPrivate && redactPrivateRepoComments === true;
}
