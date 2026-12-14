/**
 * Safe HTML sanitization for the shop notice (/admin Settings -> /upload).
 *
 * DOMPurify allow-list keeps presentational attributes (`style`, `class`) and
 * link attributes (`target`, `rel`) so the notice can carry colours, fonts,
 * spacing and badges. Scripts, event handlers, dangerous URLs and <style>
 * blocks are still removed.
 */
import DOMPurify from 'dompurify';

/** Tags a shopkeeper may use in the notice. Inline `style` on these tags is kept. */
const ALLOWED_TAGS = [
  'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
  'ul', 'ol', 'li', 'a', 'small', 'sub', 'sup', 'mark',
  'h1', 'h2', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr',
];

/** `style` is intentionally allowed: colours/fonts/spacing are the whole point. */
const ALLOWED_ATTR = ['style', 'class', 'href', 'title', 'target', 'rel', 'dir', 'align'];

/** http(s)/mailto/tel + relative links. Blocks javascript:, data:, vbscript:. */
const SAFE_URI = /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

let configured = false;
function configure() {
  if (configured) return;
  configured = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    // Links always get a safe rel so a notice cannot hand the customer an
    // opener / reverse-tabnabbing exploit.
    if (node.tagName === 'A') {
      const a = node as HTMLAnchorElement;
      a.setAttribute('rel', 'noopener noreferrer nofollow');
      if (a.getAttribute('target') === '_blank') a.setAttribute('target', '_blank');
    }
  });
}

/** Sanitize admin-authored notice HTML for rendering with dangerouslySetInnerHTML. */
export function sanitizeNotice(html: string): string {
  configure();
  return DOMPurify.sanitize(html ?? '', {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: SAFE_URI,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'svg', 'math', 'link', 'meta'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'formaction', 'srcdoc'],
    KEEP_CONTENT: true,
  });
}

/** Render-ready check: is there any visible content after sanitizing? */
export function hasNotice(html: string): boolean {
  const clean = sanitizeNotice(html);
  const text = clean.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim();
  return text.length > 0 || /<(?:br|li|ul|ol|p|div|hr|table|h[1-4])\b/i.test(clean);
}
