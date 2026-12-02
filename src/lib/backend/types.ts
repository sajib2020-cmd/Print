import type { NewOrder, Order, OrderPage, PaperSize, ShopSettings } from '../../types';

export interface Backend {
  mode: 'demo' | 'cloud';
  /** Safe to call again with the same order.id after a network failure. */
  submit(order: NewOrder, onProgress?: (done: number, total: number) => void): Promise<number>;
  listOrders(): Promise<Order[]>;
  /** Calls back whenever the queue may have changed. */
  subscribe(onChange: () => void): () => void;
  /** Calls back when shop settings (notice) may have changed. */
  subscribeSettings(onChange: () => void): () => void;
  getFile(path: string): Promise<Blob>;
  /** Time-limited signed URL for a stored file (private bucket). */
  getSignedUrl(path: string, expiresInSeconds?: number): Promise<string>;
  updatePages(orderId: string, pages: OrderPage[]): Promise<void>;
  /** Change an order's paper size (A4 / A5 / Legal). */
  updatePaperSize(orderId: string, paperSize: PaperSize): Promise<void>;
  deleteOrder(order: Order): Promise<void>;
  /** Privacy sweep: removes anything older than the given age. */
  purgeOlderThan(hours: number): Promise<void>;
  isSignedIn(): Promise<boolean>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** Shop notice + flags. */
  getShopSettings(): Promise<ShopSettings>;
  saveShopSettings(settings: ShopSettings): Promise<void>;
  /** Reset the sequential serial counter back to #001. `dailyOnly` clears only today's key. */
  resetTokens(dailyOnly?: boolean): Promise<void>;
}
