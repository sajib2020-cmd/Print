/**
 * ONE renderer for the customer notice, used by BOTH:
 *   - /upload  (below the shop header, for customers)
 *   - /admin   (Settings -> live preview, for the shopkeeper)
 *
 * Same `.customer-notice-render` wrapper, same unlayered CSS, same DOMPurify
 * pass. Inline `style="color:...; font-family:...;"` and custom classes are
 * preserved exactly, so the preview matches the customer page.
 */
import { hasNotice, sanitizeNotice } from '../lib/sanitize';

interface Props {
  html: string;
  /** Layout only (margins/position). Visual styling lives in `.customer-notice-render`. */
  className?: string;
}

export default function CustomerNotice({ html, className = '' }: Props) {
  if (!hasNotice(html)) return null;
  return (
    <div className={`customer-notice-render${className ? ` ${className}` : ''}`}>
      {/* Sanitized allow-list HTML; style/class and link target/rel survive. */}
      <div dangerouslySetInnerHTML={{ __html: sanitizeNotice(html) }} />
    </div>
  );
}
