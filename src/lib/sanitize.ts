/**
 * Safe HTML sanitization for the shop notice (/admin Settings -> /upload).
 *
 * Goal: keep the shopkeeper's EXACT colours and fonts (inline `style` values,
 * `class` names, headings, tables) while removing scripts, event handlers,
 * dangerous URLs and `data-*` attributes.
 */
import DOMPurify from 'dompurify';

/** Tags the shopkeeper may use. Inline `style`/`class` on these tags are kept. */
const ALLOWED_TAGS = [
  'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span',
  'ul', 'ol', 'li', 'a', 'small', 'sub', 'sup', 'mark',
  'h1', 'h2', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr',
];

/** `style` and `class` are intentionally allowed — styling is the whole point. */
const ALLOWED_ATTR = ['style', 'class', 'href', 'title', 'target', 'rel', 'dir', 'align'];

/**
 * CSS properties accepted inside inline `style="..."`.
 * Everything else (position, z-index, url(), expressions, imports) is dropped.
 */
const SAFE_CSS_PROPERTIES = new Set([
  'color', 'background', 'background-color',
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant',
  'line-height', 'letter-spacing', 'word-spacing',
  'text-align', 'text-decoration', 'text-transform', 'text-indent',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-color', 'border-width', 'border-style', 'border-radius',
  'width', 'height', 'max-width', 'min-width',
  'display', 'white-space', 'vertical-align', 'opacity',
]);

/** http(s)/mailto/tel + relative links. Blocks javascript:, data:, vbscript:. */
const SAFE_URI = /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

let configured = false;
function configure() {
  if (configured) return;
  configured = true;

  // DOMPurify 3.x has no ALLOWED_CSS_PROPERTIES option, so filter the style
  // attribute ourselves. Only safe declarations survive; colours/fonts/spacing
  // written by the shopkeeper are preserved verbatim.
  DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
    if (data.attrName !== 'style') return;
    const raw = data.attrValue;
    if (!raw) return;
    const kept: string[] = [];
    for (const declaration of raw.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      const prop = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (!SAFE_CSS_PROPERTIES.has(prop)) continue;
      if (/url\s*\(|expression\s*\(|@import|javascript:|data:/i.test(value)) continue;
      kept.push(`${prop}: ${value}`);
    }
    data.attrValue = kept.join('; ');
    data.keepAttr = kept.length > 0;
  });

  // Links always get a safe rel so a notice cannot hand the customer an
  // opener / reverse-tabnabbing exploit.
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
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
    ALLOW_DATA_ATTR: false,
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
