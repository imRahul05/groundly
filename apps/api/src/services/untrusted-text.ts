/** Makes a value safe inside a quoted attribute of a delimiter tag. */
export function sanitizeXmlAttribute(value: string | number): string {
  return String(value)
    .replace(/[\r\n<>]/g, ' ')
    .replace(/"/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Neutralizes delimiter tags forged inside untrusted text. */
export function escapeUntrustedContent(content: string, tagPrefix?: string): string {
  let escaped = content
    .replace(/<\/untrusted_document_chunk\s*>/gi, '&lt;/untrusted_document_chunk&gt;')
    // Opening tags too: otherwise a document could fake a passage of its own.
    .replace(/<(\s*\/?\s*untrusted_)/gi, '&lt;$1');

  if (tagPrefix && !tagPrefix.toLowerCase().startsWith('untrusted_')) {
    const safePrefix = tagPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    escaped = escaped.replace(
      new RegExp(`<\\/${safePrefix}`, 'gi'),
      `&lt;/${tagPrefix}`
    );
  }

  return escaped;
}
