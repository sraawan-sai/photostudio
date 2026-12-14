/** Decoded images for the print layout, kept outside React/Zustand. */
import type { PlacedImage } from '@engine/index';

const bitmaps = new Map<string, ImageBitmap>();
let n = 0;

export async function loadPrintImage(blob: Blob, name: string): Promise<PlacedImage> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'default' });
  const imageId = `pimg_${++n}`;
  bitmaps.set(imageId, bmp);
  return { imageId, name, pxW: bmp.width, pxH: bmp.height };
}

export function getPrintBitmap(id: string | undefined): ImageBitmap | undefined {
  return id ? bitmaps.get(id) : undefined;
}

export function isImageFile(f: File): boolean {
  return f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name);
}
