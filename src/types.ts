export interface Point { x: number; y: number }

/** Corners in order: top-left, top-right, bottom-right, bottom-left. Normalised 0..1 of the stored image. */
export type Quad = [Point, Point, Point, Point];

export type Rotation = 0 | 90 | 180 | 270;
export type JobType = 'id_card' | 'document';
export type ColorMode = 'color' | 'bw';
export type PageRole = 'front' | 'back' | 'page';

/** Non-destructive edit: the original photo is kept and the crop is re-rendered from these values. */
export interface PageEdit {
  quad: Quad;
  rotation: Rotation;
  enhance: boolean;
}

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
  copies: number;
  colorMode: ColorMode;
  pages: NewPage[];
}
