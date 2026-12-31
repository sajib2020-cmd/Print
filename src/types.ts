export interface Point { x: number; y: number }

/** Corners in order: top-left, top-right, bottom-right, bottom-left. Normalised 0..1 of the stored image. */
export type Quad = [Point, Point, Point, Point];

export type Rotation = 0 | 90 | 180 | 270;
/** `id_card` = NID front+back, `document` = photos/PDF, `passport_photo` = 40x50mm studio photo. */
export type JobType = 'id_card' | 'document' | 'passport_photo';
export type ColorMode = 'color' | 'bw';
export type PageRole = 'front' | 'back' | 'page';

/** Output paper. Millimetres. A4 210x297, A5 148x210, Legal 216x356. */
export type PaperSize = 'A4' | 'A5' | 'Legal';

export const JOB_TYPES: readonly JobType[] = ['id_card', 'document', 'passport_photo'];
export const PAPER_SIZES: readonly PaperSize[] = ['A4', 'A5', 'Legal'];
export const DEFAULT_PAPER: PaperSize = 'A4';

/** Bangladesh passport photo: 40mm x 50mm (4:5). `SMALL` = international 35x45. */
export const PASSPORT_MM = { w: 40, h: 50 } as const;
export const PASSPORT_MM_SMALL = { w: 35, h: 45 } as const;

/** Value used in PageEdit.background to keep a transparent PNG (no solid fill). */
export const PASSPORT_TRANSPARENT_BG = 'transparent';

/** Studio backgrounds offered for passport photos, including transparent PNG. */
export const PASSPORT_BACKGROUNDS = [
  { id: 'transparent', name: 'Transparent (PNG / No BG)', nameBn: 'স্বচ্ছ', color: PASSPORT_TRANSPARENT_BG },
  { id: 'blue', name: 'Blue', nameBn: 'নীল', color: '#2B7DE9' },
  { id: 'white', name: 'White', nameBn: 'সাদা', color: '#FFFFFF' },
  { id: 'lightblue', name: 'Light Blue', nameBn: 'হালকা নীল', color: '#7CC2F2' },
  { id: 'red', name: 'Red', nameBn: 'লাল', color: '#D32F2F' },
] as const;

/** Non-destructive edit: the original photo is kept and the crop is re-rendered from these values. */
export interface PageEdit {
  quad: Quad;
  rotation: Rotation;
  enhance: boolean;
  /** Solid studio background for passport photos (CSS color). Background removal must be applied to the source. */
  background?: string;
  /** Straightening / কঙ্কুনি angle in degrees, -25..25. Applied after the 4:5 crop. */
  tilt?: number;
  /** Rotate the SOURCE by 0/90/180/270 before cropping (passport orientation fix). `quad` is in rotated space. */
  sourceRotation?: Rotation;
}

/** Max straightening angle accepted by the UI and the SQL sanitizer. */
export const PASSPORT_TILT_LIMIT = 25;

export interface OrderPage {
  role: PageRole;
  name: string;
  mime: string;
  path: string;
  edit: PageEdit | null; // null for PDF files
}

export interface Order {
  id: string;
  token: number;
  createdAt: string;
  customerName: string;
  phoneLast4: string;
  jobType: JobType;
  paperSize: PaperSize;
  copies: number;
  colorMode: ColorMode;
  pages: OrderPage[];
}

export interface NewPage {
  role: PageRole;
  name: string;
  blob: Blob;
  edit: PageEdit | null;
}

export interface NewOrder {
  id: string;
  customerName: string;
  phoneLast4: string;
  jobType: JobType;
  paperSize: PaperSize;
  copies: number;
  colorMode: ColorMode;
  pages: NewPage[];
}

/** Shop-wide settings stored in Supabase `shop_settings`. */
export interface ShopSettings {
  notice: string;
  noticeActive: boolean;
  dailyTokenReset: boolean;
}

export const DEFAULT_SHOP_SETTINGS: ShopSettings = { notice: '', noticeActive: false, dailyTokenReset: false };

/** `#001`, `#002`, ... token shown to customers + staff. */
export const formatToken = (n: number): string => `#${String(n).padStart(3, '0')}`;
