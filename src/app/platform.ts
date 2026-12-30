export interface PrinterEntry { name: string; displayName: string; isDefault: boolean; isVirtual: boolean }

/** Bridge to the Electron preload API, with browser fallbacks so the UI also runs in a plain browser (dev + e2e). */
export interface DesktopAPI {
  isDesktop: true;
  openImages(): Promise<{ name: string; path: string; data: Uint8Array }[]>;
  takePendingFiles?(): Promise<{ name: string; path: string; data: Uint8Array }[]>;
  onOpenFiles?(cb: (files: { name: string; path: string; data: Uint8Array }[]) => void): () => void;
  saveAs(name: string, data: Uint8Array): Promise<string | null>;
  pickSavePath?(suggestedName: string, types: { name: string; extensions: string[] }[]): Promise<string | null>;
  write(path: string, data: Uint8Array): Promise<boolean>;
  /** Opens the PDF in the system viewer; '' on success, else an error message. */
  openPdfForPrint?(name: string, data: Uint8Array): Promise<string>;
  listPrinters?(): Promise<PrinterEntry[]>;
  printImage?(args: { png: Uint8Array; widthMm: number; heightMm: number; deviceName: string; copies: number }): Promise<string>;
  session?: {
    save(files: { name: string; data: Uint8Array }[]): Promise<boolean>;
    take(): Promise<{ name: string; data: Uint8Array }[]>;
    saveLayout(data: Uint8Array): Promise<boolean>;
    loadLayout(): Promise<Uint8Array | null>;
  };
  appInfo(): Promise<{ platform: string; version: string }>;
  setTitle(t: string): void;
  updates?: {
    check(): Promise<unknown>;
    status(): Promise<unknown>;
    install(): Promise<boolean>;
    onStatus(cb: (s: unknown) => void): () => void;
  };
}
declare global { interface Window { photostudio?: DesktopAPI } }

export const desktop: DesktopAPI | undefined = typeof window !== 'undefined' ? window.photostudio : undefined;
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** A file to open; path is set when it came from disk through the desktop shell. */
export type PickedFile = { name: string; blob: Blob; path?: string };

/** Files delivered by the desktop shell (dialog, double-click, Open with) as blobs. */
export const toPicked = (files: { name: string; path?: string; data: Uint8Array }[]): PickedFile[] =>
  files.map((f) => ({ name: f.name, blob: new Blob([f.data as unknown as BlobPart]), ...(f.path ? { path: f.path } : {}) }));

export async function pickImageFiles(): Promise<PickedFile[]> {
  if (desktop) return toPicked(await desktop.openImages());
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,.pss,.psd,.pstudio,.tif,.tiff';
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])].map((f) => ({ name: f.name, blob: f })));
    input.click();
  });
}

export async function saveBytes(name: string, data: Uint8Array, mime: string): Promise<string | null> {
  if (desktop) return desktop.saveAs(name, data);
  const url = URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

/** Decode an image file into straight RGBA pixels. */
export async function decodeImage(blob: Blob): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const img = ctx.getImageData(0, 0, c.width, c.height);
  return { width: img.width, height: img.height, data: img.data };
}
