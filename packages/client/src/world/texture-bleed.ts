// Foliage cards (grass blades, leaf sprigs) are drawn on a canvas over a transparent background. A canvas stores transparent pixels as black, so when the GPU
// builds the mip chain (for the distance) it averages that black into the blade colour: far grass and tree canopies come out darker and dirtier than near ones,
// and the alpha-tested edge gets a dark fringe. Padding the fully transparent texels with the cards' own average colour fixes it for free: the pixels are
// never seen up close (alpha 0), they only feed the mips. Pure helpers here; `bledCardTexture` builds the DataTexture from a canvas.
import * as THREE from 'three';

/** Average colour (0..255) of the pixels with alpha >= `min`, weighted by alpha; null when there are none. */
export function averageCardColour(data: ArrayLike<number>, min = 128): [number, number, number] | null {
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i + 3 < data.length; i += 4) { const a = data[i + 3]; if (a >= min) { r += data[i] * a; g += data[i + 1] * a; b += data[i + 2] * a; w += a; } }
  return w > 0 ? [r / w, g / w, b / w] : null;
}

/** Copy of RGBA `data` with every pixel of alpha < `below` given the card's average colour (alpha kept). Pixels that carry any alpha keep their own colour. */
export function bleedTransparent(data: ArrayLike<number>, below = 8): Uint8Array {
  const out = Uint8Array.from(data as ArrayLike<number>), avg = averageCardColour(data);
  if (!avg) return out;
  const r = Math.round(avg[0]), g = Math.round(avg[1]), b = Math.round(avg[2]);
  for (let i = 0; i + 3 < out.length; i += 4) if (out[i + 3] < below) { out[i] = r; out[i + 1] = g; out[i + 2] = b; }
  return out;
}

/** Flip rows (canvas row 0 is the top, a DataTexture's row 0 is the bottom, as CanvasTexture's flipY would have done). */
export function flipRows(data: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(data.length), row = w * 4;
  for (let y = 0; y < h; y++) out.set(data.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
  return out;
}

/** A sRGB, mip-mapped, anisotropic texture of a canvas card with its transparent texels padded; falls back to a plain CanvasTexture where the pixels cannot be read. */
export function bledCardTexture(canvas: HTMLCanvasElement, anisotropy: number): THREE.Texture {
  try {
    const w = canvas.width, h = canvas.height, ctx = canvas.getContext('2d');
    if (ctx) {
      const px = ctx.getImageData(0, 0, w, h).data;
      const tex = new THREE.DataTexture(flipRows(bleedTransparent(px), w, h), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = anisotropy; tex.needsUpdate = true;
      return tex;
    }
  } catch { /* tainted / unreadable canvas: the plain texture below */ }
  const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy; return t;
}
