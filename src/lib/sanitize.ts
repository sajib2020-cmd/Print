/** Safe HTML sanitization for the shop notice (/admin Settings -> /upload). DOMPurify + strict allow-list. */
import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'b', 'strong', 'i', 'em', 'u', 's', 'br', 'p', 'div', 'span', 'ul', 'ol', 'li', 'a', 'small', 'sub', 'sup', 'mark', 'h3', 'h4',
];
const ALLOWED_ATTR = ['style', 'href', 'title', 'target', 'rel', 'class'];
// http(s)/mailto/tel links + relative; no javascript:/data:/vbscript:
const SAFE_URI = /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

let configured = false;
function configure() {
  if (configured) return;
  configured = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    // external links open safely
    if (node.tagName === 'A') {
      const a = node as HTMLAnchorElement;
      a.setAttribute('rel', 'noopener noreferrer nofollow');
      if (a.getAttribute('target') === '_blank') a.setAttribute('target', '_blank');
    }
  });
}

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
  const clean = sanitizeNotice(html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  return clean.length > 0 || /<br|<li|<ul|<ol|<p|<div/i.test(sanitizeNotice(html));
}
