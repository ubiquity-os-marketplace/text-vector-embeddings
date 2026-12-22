const FOOTNOTE_DEF_REGEX = /\[\^deduplication-(\d+)\^\]:\s*⚠\s*\d+%\s*possible\s*duplicate\s*-\s*[^\n]+(\n|$)/g;
const FOOTNOTE_REF_REGEX = /\[\^deduplication-(\d+)\^\]/g;

export function removeCautionMessages(content: string): string {
  const cautionRegex = />[!CAUTION]\n> This issue may be a duplicate of the following issues:\n((> - \[[^\]]+\]\([^)]+\)\n)+)/g;
  return content.replace(cautionRegex, "");
}

export function stripDuplicateFootnotes(content: string): string {
  const footnotes = content.match(FOOTNOTE_DEF_REGEX);
  let contentWithoutFootnotes = content.replace(FOOTNOTE_DEF_REGEX, "");
  if (footnotes) {
    footnotes.forEach((footnote) => {
      const footnoteNumber = footnote.match(/deduplication-(\d+)/)?.[1];
      if (!footnoteNumber) {
        return;
      }
      contentWithoutFootnotes = contentWithoutFootnotes.replace(
        new RegExp(`\\\\[\\\\^deduplication-${footnoteNumber}\\\\^\\\\]`, "g"),
        ""
      );
    });
  }
  return removeCautionMessages(contentWithoutFootnotes);
}

export function getFootnoteRef(number: number): string {
  return `[^deduplication-${number}^]`;
}

export function getFootnoteDef(
  number: number,
  similarity: number,
  title: string,
  url: string
): string {
  return `[^deduplication-${number}^]: ⚠ ${similarity}% possible duplicate - [${title}](${url}#${number})\n\n`;
}
