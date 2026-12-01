import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../../config';
import type { Order, OrderPage } from '../../types';
import { dhakaDay } from '../id';
import type { Backend } from './types';

const BUCKET = 'uploads';

interface Row {
  id: string;
  token: number;
  created_at: string;
  customer_name: string;
  phone_last4: string;
  job_type: Order['jobType'];
  copies: number;
  color_mode: Order['colorMode'];
  pages: OrderPage[];
}

const toOrder = (r: Row): Order => ({
  id: r.id, token: r.token, createdAt: r.created_at, customerName: r.customer_name,
  phoneLast4: r.phone_last4, jobType: r.job_type, copies: r.copies, colorMode: r.color_mode, pages: r.pages,
});

function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Network timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export function createSupabaseBackend(): Backend {
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const bucket = () => sb.storage.from(BUCKET);

  /** Delete every file in one order folder and confirm that nothing is left. */
  async function removeFolder(folder: string) {
    const before = await bucket().list(folder, { limit: 100 });
    if (before.error) throw before.error;
    if (before.data.length) {
      const res = await bucket().remove(before.data.map((f) => `${folder}/${f.name}`));
      if (res.error) throw res.error;
    }
    const after = await bucket().list(folder, { limit: 100 });
    if (after.error) throw after.error;
    if (after.data.length) throw new Error('Some files could not be deleted');
  }

  const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

  async function deleteOrder(order: Order) {
    for (const folder of new Set(order.pages.map((p) => folderOf(p.path)))) await removeFolder(folder);
    const { error } = await sb.from('orders').delete().eq('id', order.id);
    if (error) throw error;
  }

  return {
    mode: 'cloud',

    async submit(order, onProgress) {
      // The folder date must stay the same across retries, so remember it per order.
      const key = `sajib.folder.${order.id}`;
      let day = dhakaDay();
      try { day = sessionStorage.getItem(key) ?? day; sessionStorage.setItem(key, day); } catch { /* private mode */ }

      let done = 0;
      const pages: OrderPage[] = order.pages.map((p, i) => ({
        role: p.role, name: p.name, mime: p.blob.type, edit: p.edit,
        path: `${day}/${order.id}/${i}-${p.role}.${p.blob.type === 'application/pdf' ? 'pdf' : 'jpg'}`,
      }));
      // Three uploads at a time: quick, without choking a weak mobile connection.
      let next = 0;
      const worker = async () => {
        while (next < pages.length) {
          const i = next++;
          const { error } = await withTimeout(
            bucket().upload(pages[i].path, order.pages[i].blob, { contentType: pages[i].mime, upsert: false }),
            90_000,
          );
          // A retry after a dropped connection may find the file already there.
          if (error && !/exists|duplicate/i.test(error.message)) throw error;
          onProgress?.(++done, pages.length);
        }
      };
      await Promise.all([worker(), worker(), worker()]);

      const { data, error } = await withTimeout(sb.rpc('create_order', {
        p_id: order.id,
        p_customer_name: order.customerName,
        p_phone_last4: order.phoneLast4,
        p_job_type: order.jobType,
        p_copies: order.copies,
        p_color_mode: order.colorMode,
        p_pages: pages,
      }), 30_000);
      if (error) throw error;
      return data as number;
    },

    async listOrders() {
      const { data, error } = await sb.from('orders').select('*').order('created_at');
      if (error) throw error;
      return (data as Row[]).map(toOrder);
    },

    subscribe(onChange) {
      const channel = sb
        .channel('orders-queue')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => onChange())
        .subscribe((status) => { if (status === 'SUBSCRIBED') onChange(); });
      // Safety net if the realtime socket drops (sleeping PC, router restart...).
      const timer = window.setInterval(onChange, 15_000);
      return () => { window.clearInterval(timer); void sb.removeChannel(channel); };
    },

    async getFile(path) {
      const { data, error } = await bucket().download(path);
      if (error) throw error;
      return data;
    },

    async updatePages(orderId, pages) {
      const { error } = await sb.from('orders').update({ pages }).eq('id', orderId);
      if (error) throw error;
    },

    deleteOrder,

    async purgeOlderThan(hours) {
      const cutoff = new Date(Date.now() - hours * 3600_000);
      const old = await sb.from('orders').select('*').lt('created_at', cutoff.toISOString());
      if (old.error) throw old.error;
      for (const row of old.data as Row[]) await deleteOrder(toOrder(row));

      // Orphans: files uploaded by customers who lost connection before the order was created.
      const days = await bucket().list('', { limit: 100 });
      if (days.error) throw days.error;
      const live = await sb.from('orders').select('id');
      if (live.error) throw live.error;
      const liveIds = new Set((live.data as { id: string }[]).map((r) => r.id));
      // Only whole days that ended before the cutoff.
      for (const d of days.data) {
        if (d.name >= dhakaDay(cutoff)) continue;
        const folders = await bucket().list(d.name, { limit: 1000 });
        if (folders.error) throw folders.error;
        for (const f of folders.data) if (!liveIds.has(f.name)) await removeFolder(`${d.name}/${f.name}`);
      }
    },

    async isSignedIn() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return false;
      const { data: ok, error } = await sb.rpc('is_shop_admin');
      return !error && ok === true;
    },

    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      const { data: ok, error: e2 } = await sb.rpc('is_shop_admin');
      if (e2 || ok !== true) {
        await sb.auth.signOut();
        throw new Error('This account is not registered as the shop admin (see README step 4).');
      }
    },

    async signOut() { await sb.auth.signOut(); },
  };
}
