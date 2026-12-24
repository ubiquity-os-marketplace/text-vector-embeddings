const FOOTNOTE_DEF_REGEX = /\[\^(?:dedup-)?(\d+)\^\]: ⚠ \d+% possible duplicate - [^\n]+(\n|$)/g;

export function removeCautionMessages(content: string): string {
  const cautionRegex = />[!CAUTION]\n> This issue may be a duplicate of the following issues:\n((> - \[[^\]]+\]\([^)]+\)\n)+)/g;
  return content.replace(cautionRegex, "");
}

export function stripDuplicateFootnotes(content: string): string {
  const footnotes = content.match(FOOTNOTE_DEF_REGEX);
  let contentWithoutFootnotes = content.replace(FOOTNOTE_DEF_REGEX, "");
  if (footnotes) {
    footnotes.forEach((footnote) => {
      const footnoteNumber = footnote.match(/(?:dedup-)?(\d+)/)?.[1];
      if (!footnoteNumber) {
        return;
      }
      // Remove both old-format [^N^] and new-format [^dedup-N^] references
      contentWithoutFootnotes = contentWithoutFootnotes.replace(new RegExp(`\\[\\^dedup-${footnoteNumber}\\^\\]`, "g"), "");
      contentWithoutFootnotes = contentWithoutFootnotes.replace(new RegExp(`\\[\\^0*${footnoteNumber}\\^\\]`, "g"), "");
    });
  }
  return removeCautionMessages(contentWithoutFootnotes);
}
