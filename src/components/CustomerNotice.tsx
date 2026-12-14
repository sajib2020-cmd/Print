/**
 * ONE renderer for the customer notice, used by both:
 *   - /upload     (under the shop header, for customers)
 *   - /admin      (Settings -> live preview, for the shopkeeper)
 *
 * Same wrapper, same `.customer-notice-content` CSS, same DOMPurify pass,
 * so what is designed in Settings is exactly what appears on /upload.
 */
import { hasNotice, sanitizeNotice } from '../lib/sanitize';

interface Props {
  html: string;
  /** Layout only (margins/position). All visual styling lives in `.customer-notice-content`. */
  className?: string;
}

export default function CustomerNotice({ html, className = '' }: Props) {
  if (!hasNotice(html)) return null;
  return (
    <div className={`customer-notice-content${className ? ` ${className}` : ''}`}>
      {/* Sanitized allow-list HTML: inline style/class and link target/rel are
          preserved, never escaped into plain text. */}
      <div dangerouslySetInnerHTML={{ __html: sanitizeNotice(html) }} />
    </div>
  );
}
