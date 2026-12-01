import type { NewOrder, Order, OrderPage } from '../../types';

export interface Backend {
  mode: 'demo' | 'cloud';
  /** Safe to call again with the same order.id after a network failure. */
  submit(order: NewOrder, onProgress?: (done: number, total: number) => void): Promise<number>;
  listOrders(): Promise<Order[]>;
  /** Calls back whenever the queue may have changed. */
  subscribe(onChange: () => void): () => void;
  getFile(path: string): Promise<Blob>;
  updatePages(orderId: string, pages: OrderPage[]): Promise<void>;
  deleteOrder(order: Order): Promise<void>;
  /** Privacy sweep: removes anything older than the given age. */
  purgeOlderThan(hours: number): Promise<void>;
  isSignedIn(): Promise<boolean>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}
