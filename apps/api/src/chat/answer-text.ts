/** Explains an answer that ended early; null when it completed normally. */
export function getIncompleteAnswerNotice(
  text: string,
  finishReason: 'stop' | 'length' | 'content-filter' | 'other'
): string | null {
  if (finishReason === 'length') {
    return '\n\n_This answer reached the length limit and was cut off. Ask me to continue, or ask a narrower question._';
  }
  if (text.trim().length === 0) {
    return finishReason === 'content-filter'
      ? 'The AI provider blocked this answer. Try rephrasing the question or switching models.'
      : 'The model returned an empty answer. Please try again or switch models.';
  }
  return null;
}

export function buildAbstentionText(activeDocumentCount: number): string {
  return activeDocumentCount === 0
    ? 'You do not have any indexed documents ready yet. Upload a PDF, DOCX, CSV, or Markdown file in the left panel to start asking grounded questions.'
    : `I could not find reliable evidence in your ${activeDocumentCount} active document(s) to answer this question. Rather than guessing, I have abstained. Try rephrasing with terms from the document or uploading a document that covers this topic.`;
}
