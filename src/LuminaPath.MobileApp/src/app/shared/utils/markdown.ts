import DOMPurify from 'dompurify';
import { marked } from 'marked';

/**
 * Shared safe Markdown -> sanitized HTML renderer used across quest notes and
 * game journal notes.
 *
 * - `gfm: true` -> GitHub-flavoured markdown (task lists, autolinks, fenced code).
 * - `breaks: true` -> single newlines render as `<br>`.
 * - `DOMPurify.sanitize` strips raw script tags, event handlers, and unsafe URLs.
 */
export function renderMarkdown(source: string): string {
  if (!source) return '';
  const html = marked.parse(source, { gfm: true, breaks: true }) as string;
  return DOMPurify.sanitize(html, { RETURN_TRUSTED_TYPE: false });
}
