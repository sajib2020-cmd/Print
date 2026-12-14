import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../../config';
import { DEFAULT_SHOP_SETTINGS, type Order, type OrderPage, type PaperSize, type ShopSettings } from '../../types';
import { dhakaDay } from '../id';
import type { Backend } from './types';

const BUCKET = 'uploads';

/** Only ever delete folders shaped `<day>/<order-uuid>` inside the uploads bucket. */
const ORDER_FOLDER = /^\d{4}-\d{2}-\d{2}\/[0-9a-fA-F-]{36}$/;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Row {
  id: string;
  token: number;
  created_at: string;
  customer_name: string;
  phone_last4: string;
  job_type: Order['jobType'];
  paper_size?: Order['paperSize'];
  copies: number;
  color_mode: Order['colorMode'];
  pages: OrderPage[];
}

const toOrder = (r: Row): Order => ({
  id: r.id, token: r.token, createdAt: r.created_at, customerName: r.customer_name,
  phoneLast4: r.phone_last4, jobType: r.job_type, paperSize: r.paper_size ?? 'A4',
  copies: r.copies, colorMode: r.color_mode, pages: r.pages,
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

  /** Delete every file in one order folder (paging until empty) and confirm nothing is left. */
  async function removeFolder(folder: string) {
    if (!ORDER_FOLDER.test(folder)) throw new Error(`Refusing to delete unexpected folder: ${folder}`);
    for (let round = 0; round < 100; round++) {
      const { data, error } = await bucket().list(folder, { limit: 100 });
      if (error) throw error;
      if (!data.length) return;
      const res = await bucket().remove(data.map((f) => `${folder}/${f.name}`));
      if (res.error) throw res.error;
      await sleep(50); // let storage settle before re-listing
    }
    throw new Error('Some files could not be deleted');
  }

  const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

  /** List a storage folder fully, paging until exhausted. */
  async function listAll(folder: string): Promise<string[]> {
    const names: string[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await bucket().list(folder, { limit: 1000, offset });
      if (error) throw error;
      names.push(...data.map((d) => d.name));
      if (data.length < 1000) break;
    }
    return names;
  }

  async function deleteOrder(order: Order) {
    // Re-read the stored pages; never trust caller-supplied paths for a folder delete.
    const { data: row } = await sb.from('orders').select('pages').eq('id', order.id).maybeSingle();
    const stored = ((row?.pages as OrderPage[] | undefined) ?? []).map((p) => p.path);
    const fromArg = order.pages.map((p) => p.path);
    const folders = new Set<string>();
    for (const path of [...stored, ...fromArg]) {
      const folder = folderOf(path);
      if (ORDER_FOLDER.test(folder)) folders.add(folder);
    }
    // Also sweep the canonical `<day>/<id>` folder in case pages was emptied.
    const day = order.createdAt ? dhakaDay(new Date(order.createdAt)) : dhakaDay();
    const canonical = `${day}/${order.id}`;
    if (ORDER_FOLDER.test(canonical)) folders.add(canonical);

    for (const folder of folders) await removeFolder(folder);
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
      const pages: OrderPage[] = order.pages.map((p, i) => {
        const isPdf = p.blob.type === 'application/pdf';
        const isPng = p.blob.type === 'image/png';
        const mime = isPdf ? 'application/pdf' : isPng ? 'image/png' : 'image/jpeg';
        const ext = isPdf ? 'pdf' : isPng ? 'png' : 'jpg';
        return {
          role: p.role, name: p.name, mime, edit: isPdf ? null : p.edit,
          path: `${day}/${order.id}/${i}-${p.role}.${ext}`,
        };
      });
      // Three uploads at a time: quick, without choking a weak mobile connection.
      let next = 0;
      const worker = async () => {
        while (next < pages.length) {
          const i = next++;
          const { error } = await withTimeout(
            bucket().upload(pages[i].path, order.pages[i].blob, { contentType: pages[i].mime, upsert: false }),
            90_000,
          );
          // (content type is normalised to image/jpeg or application/pdf above)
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
        p_paper_size: order.paperSize ?? 'A4',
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
      // Safety net if the realtime socket drops (sleeping PC, router restart...). Poll every 4s.
      const timer = window.setInterval(onChange, 4_000);
      return () => { window.clearInterval(timer); void sb.removeChannel(channel); };
    },

    subscribeSettings(onChange) {
      const channel = sb
        .channel('shop-settings')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shop_settings' }, () => onChange())
        .subscribe((status) => { if (status === 'SUBSCRIBED') onChange(); });
      const timer = window.setInterval(onChange, 4_000);
      return () => { window.clearInterval(timer); void sb.removeChannel(channel); };
    },

    async getFile(path) {
      const { data, error } = await bucket().download(path);
      if (error) throw error;
      return data;
    },

    async getSignedUrl(path, expiresInSeconds = 3600) {
      const { data, error } = await bucket().createSignedUrl(path, expiresInSeconds);
      if (error) throw error;
      return data.signedUrl;
    },

    async updatePages(orderId, pages) {
      // Server-side sanitise: only `edit` can change; storage paths are preserved.
      const { error } = await sb.rpc('update_order_pages', { p_order_id: orderId, p_pages: pages });
      if (error) throw error;
    },

    async updatePaperSize(orderId, paperSize) {
      const { error } = await sb.rpc('update_paper_size', { p_order_id: orderId, p_paper_size: paperSize });
      if (error) throw error;
    },

    deleteOrder,

    async purgeOlderThan(hours) {
      const cutoff = new Date(Date.now() - hours * 3600_000);
      const old = await sb.from('orders').select('*').lt('created_at', cutoff.toISOString());
      if (old.error) throw old.error;
      for (const row of old.data as Row[]) await deleteOrder(toOrder(row));

      // Orphans: files uploaded by customers who lost connection before the order was created.
      const days = await listAll('');
      const live = await sb.from('orders').select('id');
      if (live.error) throw live.error;
      const liveIds = new Set((live.data as { id: string }[]).map((r) => r.id));
      const cutoffDay = dhakaDay(cutoff);
      // Only whole days that ended before the cutoff.
      for (const dayName of days) {
        if (dayName >= cutoffDay) continue;
        for (const name of await listAll(dayName)) {
          if (liveIds.has(name)) continue;
          const folder = `${dayName}/${name}`;
          if (!ORDER_FOLDER.test(folder)) continue;
          await removeFolder(folder);
        }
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

    async getShopSettings() {
      const { data, error } = await sb.from('shop_settings').select('*').eq('id', true).maybeSingle();
      if (error) throw error;
      if (!data) return { ...DEFAULT_SHOP_SETTINGS };
      return {
        notice: (data.notice as string) ?? '',
        noticeActive: Boolean(data.notice_active),
        dailyTokenReset: Boolean(data.daily_token_reset),
      };
    },

    async saveShopSettings(settings) {
      const { error } = await sb.from('shop_settings').update({
        notice: settings.notice.slice(0, 2000),
        notice_active: settings.noticeActive,
        daily_token_reset: settings.dailyTokenReset,
      }).eq('id', true);
      if (error) throw error;
    },

    async resetTokens(dailyOnly = false) {
      const { error } = await sb.rpc('reset_tokens', { p_daily_only: dailyOnly });
      if (error) throw error;
    },
  };
}
