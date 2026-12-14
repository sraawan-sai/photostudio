/** Bridge to the Electron preload API, with browser fallbacks so the UI also runs in a plain browser (dev + e2e). */
export interface DesktopAPI {
  isDesktop: true;
  openImages(): Promise<{ name: string; path: string; data: Uint8Array }[]>;
  saveAs(name: string, data: Uint8Array): Promise<string | null>;
  write(path: string, data: Uint8Array): Promise<boolean>;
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

export async function pickImageFiles(): Promise<{ name: string; blob: Blob }[]> {
  if (desktop) {
    const files = await desktop.openImages();
    return files.map((f) => ({ name: f.name, blob: new Blob([f.data as unknown as BlobPart]) }));
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,.psd';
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
