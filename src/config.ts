const env = import.meta.env;

export const SHOP = {
  nameBn: 'সজীব কম্পিউটার এন্ড টেলিকম',
  nameEn: 'Sajib Computer & Telecom',
  phone: (env.VITE_SHOP_PHONE as string | undefined)?.trim() ?? '',
};

export const SUPABASE_URL = (env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
export const SUPABASE_ANON_KEY = (env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
export const CLOUD_ENABLED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const ADMIN_PIN = (env.VITE_ADMIN_PIN as string | undefined)?.trim() || '1234';
export const PUBLIC_UPLOAD_URL = (env.VITE_PUBLIC_UPLOAD_URL as string | undefined)?.trim() ?? '';
export const RETENTION_HOURS = Number(env.VITE_RETENTION_HOURS) > 0 ? Number(env.VITE_RETENTION_HOURS) : 24;

export const LIMITS = {
  maxPages: 20,
  maxCopies: 50,
  maxPdfBytes: 15 * 1024 * 1024,
  uploadMaxWidth: 1600,
  uploadMaxHeight: 2400,
  jpegQuality: 0.85,
};
