// Device classification shared by the platform layer (<html data-device>) and graphics quality (render pixel-ratio
// caps, touch default). Pure classifier + a thin DOM reader so both always agree.
//   phone   = coarse primary pointer and a short screen side under PHONE_MAX_SHORT_SIDE CSS px
//   tablet  = coarse primary pointer, short side >= PHONE_MAX_SHORT_SIDE
//   desktop = everything else (fine pointer: mouse/trackpad, incl. touchscreen laptops whose primary pointer is fine)
// An iPad or Android tablet with a keyboard / trackpad attached still counts as coarse (isTabletWithPointer): tablets play like phones.

export type DeviceClass = 'phone' | 'tablet' | 'desktop';

/** Short side (CSS px) below which a coarse-pointer device counts as a phone. */
export const PHONE_MAX_SHORT_SIDE = 500;

export function classifyDevice(coarsePointer: boolean, shortSide: number): DeviceClass {
  if (!coarsePointer) return 'desktop';
  return shortSide < PHONE_MAX_SHORT_SIDE ? 'phone' : 'tablet';
}

/** A tablet whose PRIMARY pointer reads as fine because a keyboard / trackpad / mouse is attached (iPadOS Safari reports a Mac UA, 'MacIntel' and several touch points; Android tablets say Android). */
export function isTabletWithPointer(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!nav) return false;
  const touch = nav.maxTouchPoints ?? 0;
  return (/Android/i.test(nav.userAgent ?? '') && touch > 0) || (nav.platform === 'MacIntel' && touch > 1) || /iPad/i.test(nav.userAgent ?? '');
}

/** True when the device is driven by a finger: a coarse primary pointer, or a tablet that has a keyboard / mouse attached too (it must keep its touch controls). */
export function isCoarsePointer(): boolean {
  try { if (window.matchMedia?.('(pointer: coarse)').matches === true) return true; } catch { /* no matchMedia */ }
  return isTabletWithPointer();
}

/**
 * Short side of the device in CSS px. Uses the screen (stable across rotation, browser chrome and the on-screen
 * keyboard); falls back to the window when the screen is unavailable.
 */
export function shortSide(): number {
  try {
    const s = Math.min(screen.width || 0, screen.height || 0);
    if (s > 0) return s;
  } catch { /* no screen */ }
  try { return Math.min(window.innerWidth || 0, window.innerHeight || 0); } catch { return 0; }
}

export function deviceClass(): DeviceClass {
  if (typeof window === 'undefined') return 'desktop';
  return classifyDevice(isCoarsePointer(), shortSide());
}
