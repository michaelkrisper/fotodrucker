import { filmSize } from './crop.js';

// More pixels than any sensible zoom needs, but far fewer than a phone camera delivers.
const MAX_SIDE = 3200;

// The Mini Link takes files up to about 105 KB.
export const MAX_BYTES = 100_000;

export async function loadPhoto(blob) {
  const full = await createImageBitmap(blob);
  const shrink = MAX_SIDE / Math.max(full.width, full.height);
  if (shrink >= 1) return full;
  const small = await createImageBitmap(full, {
    resizeWidth: Math.round(full.width * shrink),
    resizeHeight: Math.round(full.height * shrink),
    resizeQuality: 'high',
  });
  full.close();
  return small;
}

/** Draws the film as the user sees it, `filmSize(crop)` pixels large. */
export function draw(ctx, photo, crop) {
  const { width, height } = filmSize(crop);
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(width / 2 + crop.x, height / 2 + crop.y);
  ctx.rotate((crop.turns * Math.PI) / 2);
  ctx.scale(crop.scale, crop.scale);
  ctx.drawImage(photo, -photo.width / 2, -photo.height / 2);
  ctx.restore();
}

/** The JPEG for the printer: always 600 x 800, a landscape film is turned clockwise for that. */
export async function renderJpeg(photo, crop) {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 800;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (crop.landscape) {
    ctx.translate(600, 0);
    ctx.rotate(Math.PI / 2);
  }
  draw(ctx, photo, crop);
  const encode = (quality) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  const blob = await bestQuality(encode, MAX_BYTES);
  return new Uint8Array(await blob.arrayBuffer());
}

/** Encodes at the highest quality that stays within `maxBytes`. */
export async function bestQuality(encode, maxBytes) {
  let high = 0.92;
  let best = await encode(high);
  if (best.size <= maxBytes) return best;
  let low = 0.1;
  best = await encode(low);
  for (let i = 0; i < 6; i++) {
    const quality = (low + high) / 2;
    const blob = await encode(quality);
    if (blob.size <= maxBytes) {
      best = blob;
      low = quality;
    } else {
      high = quality;
    }
  }
  return best;
}
