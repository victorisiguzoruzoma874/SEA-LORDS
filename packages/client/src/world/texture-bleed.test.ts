import { describe, expect, it } from 'vitest';
import { averageCardColour, bleedTransparent, flipRows } from './texture-bleed';

describe('texture-bleed', () => {
  const px = Uint8Array.from([200, 100, 50, 255, 0, 0, 0, 0, 100, 200, 0, 255, 10, 20, 30, 4]);
  it('averages only the solid pixels', () => { expect(averageCardColour(px)).toEqual([150, 150, 25]); expect(averageCardColour(Uint8Array.from([0, 0, 0, 0]))).toBeNull(); });
  it('pads fully transparent texels with that colour and leaves alpha and solid pixels alone', () => {
    const o = bleedTransparent(px);
    expect([...o.slice(4, 8)]).toEqual([150, 150, 25, 0]); expect([...o.slice(12, 16)]).toEqual([150, 150, 25, 4]);
    expect([...o.slice(0, 4)]).toEqual([200, 100, 50, 255]); expect([...o.slice(8, 12)]).toEqual([100, 200, 0, 255]);
    expect(px[4]).toBe(0);   // the input is not touched
  });
  it('an all-transparent card is returned unchanged', () => { expect([...bleedTransparent(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0]))]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]); });
  it('flips rows', () => { expect([...flipRows(Uint8Array.from([1, 1, 1, 1, 2, 2, 2, 2], ), 1, 2)]).toEqual([2, 2, 2, 2, 1, 1, 1, 1]); });
});
