/** Download order files to the shopkeeper's local PC with clean descriptive names (before server cleanup). */
import type { Backend } from './backend';
import { formatToken, type Order, type OrderPage } from '../types';

const ROLE_LABEL: Record<OrderPage['role'], string> = { front: 'Front', back: 'Back', page: 'Doc' };

function extOf(p: OrderPage): string {
  const m = p.mime === 'application/pdf' ? 'pdf' : p.mime === 'image/png' ? 'png' : 'jpg';
  const fromName = /\.(jpg|jpeg|png|pdf)$/i.exec(p.name)?.[1]?.toLowerCase();
  return fromName === 'jpeg' ? 'jpg' : (fromName ?? m);
}

/** `Token_001_NID_Front.jpg`, `Token_001_NID_Back.jpg`, `Token_001_Doc.pdf`, `Token_001_Passport.jpg`, ... */
export function fileNameFor(order: Order, page: OrderPage, index: number): string {
  const token = formatToken(order.token).replace('#', '');
  const kind = order.jobType === 'id_card' ? 'NID'
    : order.jobType === 'passport_photo' ? 'Passport'
      : 'Doc';
  const role = order.jobType === 'id_card' ? ROLE_LABEL[page.role]
    : order.jobType === 'passport_photo' ? 'Photo'
      : `Doc${index + 1}`;
  const base = `Token_${token}_${kind}_${role}`.replace(/[^A-Za-z0-9_.-]/g, '_');
  return `${base}.${extOf(page)}`;
}

/** Trigger a browser download of a blob under a clean filename. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // revoke after the click has had a chance to start
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadPage(backend: Backend, order: Order, page: OrderPage, index: number): Promise<void> {
  const blob = await backend.getFile(page.path);
  downloadBlob(blob, fileNameFor(order, page, index));
}

/** Download every file in an order (sequentially, so browsers don't block). */
export async function downloadOrder(backend: Backend, order: Order): Promise<void> {
  for (let i = 0; i < order.pages.length; i++) {
    // eslint-disable-next-line no-await-in-loop
    await downloadPage(backend, order, order.pages[i], i);
  }
}

/** Save everything to the local PC first, then delete order + files from the server. */
export async function downloadAllAndDelete(backend: Backend, order: Order): Promise<void> {
  await downloadOrder(backend, order);
  await backend.deleteOrder(order);
}
