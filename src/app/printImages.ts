/** Decoded images for the print layout, kept outside React/Zustand. The original file bytes are kept too, so a layout can be saved and restored. */
import type { PlacedImage } from '@engine/index';

const bitmaps = new Map<string, ImageBitmap>();
const sources = new Map<string, Blob>();
let n = 0;

export async function loadPrintImage(blob: Blob, name: string): Promise<PlacedImage> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'default' });
  const imageId = `pimg_${++n}`;
  bitmaps.set(imageId, bmp);
  sources.set(imageId, blob);
  return { imageId, name, pxW: bmp.width, pxH: bmp.height };
}

export function getPrintBitmap(id: string | undefined): ImageBitmap | undefined {
  return id ? bitmaps.get(id) : undefined;
}

/** The original image file a print frame shows. */
export function getPrintSource(id: string | undefined): Blob | undefined {
  return id ? sources.get(id) : undefined;
}

export function isImageFile(f: File): boolean {
  return f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);
}
