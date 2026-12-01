/** UUID v4 that also works on http:// LAN addresses, where crypto.randomUUID is unavailable. */
export function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Calendar day in Bangladesh, used for daily token numbers and storage folders. */
export const dhakaDay = (d = new Date()) => new Date(d.getTime() + 6 * 3600_000).toISOString().slice(0, 10);
