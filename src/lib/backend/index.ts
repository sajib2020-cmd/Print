import { CLOUD_ENABLED } from '../../config';
import type { Backend } from './types';

export type { Backend };

let instance: Promise<Backend> | null = null;

/** Loaded on demand so demo mode never downloads the Supabase SDK. */
export function getBackend(): Promise<Backend> {
  instance ??= (CLOUD_ENABLED
    ? import('./supabase').then((m) => m.createSupabaseBackend())
    : import('./demo').then((m) => m.demoBackend)
  ).catch((e) => { instance = null; throw e; });
  return instance;
}
