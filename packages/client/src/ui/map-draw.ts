// One drawing routine for both maps: the corner minimap (the whole world in a small square) and the world map (M: big, zoomable).
// North is up the screen (-z), east is right (+x). `view` says which part of the world is on the canvas; `full` switches on the
// detail only a big map has room for (grid values, scale bar, compass rose, building footprints, paths, points of interest and
// labels). Returns the marks it drew, in canvas pixels, for the hover tooltip.
import { FACTIONS, ISLANDS, islandLayout, shoreRadius, type FactionId } from '@ahoy/shared';
import type { Store } from '../state/store';
import { getOnFoot } from '../world/onfoot';
import { MARK_COLOR, mapMarkers, type MapMarker } from './map-model';
import { terrain } from './map-terrain';

const ENEMY = '#ff4a3d';
const NPC = '#9a9a9a';
const GOLD = '#f2c94c';

export interface MapView { w: number; h: number; /** World point at the canvas centre. */ cx: number; cz: number; /** Canvas pixels per world metre. */ ppm: number }
export interface MapMark { x: number; y: number; r: number; name: string; sub?: string }

/** Should this island's pier be lit up on the map? (A ship that can moor there, or is moored.) Pure. */
export function pierHighlighted(dock: { islandId: string; state: string } | null | undefined, islandId: string): boolean {
  return !!dock && dock.islandId === islandId && (dock.state === 'near' || dock.state === 'docked' || dock.state === 'mooring');
}

const POI_COLOR: Record<string, string> = {
  ruin: '#c8b8e8', graves: '#b0b0b8', wreckage: '#c89a6a', camp: '#e9a24a', lookout: '#9fd6ff', cliff: '#d8d0c0', cove: '#7fe0d4', resource: '#8fe39b', ridge: '#cdbb98',
};

export function drawMap(ctx: CanvasRenderingContext2D, v: MapView, store: Store, full: boolean, dpr: number): MapMark[] {
  const snap = store.snapshot;
  const marks: MapMark[] = [];
  const u = full ? 1.45 : 1;                       // icon scale
  const px = (x: number) => v.w / 2 + (x - v.cx) * v.ppm;
  const pz = (z: number) => v.h / 2 + (z - v.cz) * v.ppm;
  const visible = (x: number, y: number, pad = 12) => x > -pad && y > -pad && x < v.w + pad && y < v.h + pad;
  const now = performance.now();

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // Sea
  const g = ctx.createRadialGradient(v.w / 2, v.h / 2, Math.min(v.w, v.h) * 0.1, v.w / 2, v.h / 2, Math.max(v.w, v.h) * 0.75);
  g.addColorStop(0, '#1d4a6b');
  g.addColorStop(1, '#0c2235');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, v.w, v.h);

  // Grid: quarters on the minimap, every 200 m (with the distance from the centre of the world) on the world map.
  const half = store.worldSize / 2;
  ctx.strokeStyle = full ? 'rgba(234, 217, 176, 0.11)' : 'rgba(234, 217, 176, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = full ? 200 : store.worldSize / 4;
  for (let w = -half + step; w < half - 1; w += step) {
    const x = Math.round(px(w)) + 0.5, y = Math.round(pz(w)) + 0.5;
    ctx.moveTo(x, 0); ctx.lineTo(x, v.h);
    ctx.moveTo(0, y); ctx.lineTo(v.w, y);
  }
  ctx.stroke();
  if (full) {
    ctx.font = '600 10px system-ui, sans-serif'; ctx.fillStyle = 'rgba(234, 217, 176, 0.55)'; ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    for (let w = -half + step; w < half - 1; w += step) { ctx.fillText(`${w}`, px(w) + 3, 3); }
    for (let w = -half + step; w < half - 1; w += step) { ctx.fillText(`${w}`, 3, pz(w) + 3); }
    ctx.textBaseline = 'alphabetic';
  }

  // Relief of every island (or, until it has been built, a sandy blob in the true shoreline shape).
  const tc = terrain();
  tc.draw(ctx, px, pz, v.ppm);
  for (const isl of ISLANDS) {
    if (tc.has(isl.id)) continue;
    const trace = (scale: number) => {
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2, r = shoreRadius(isl, a) * scale * v.ppm;
        const x = px(isl.x) + Math.cos(a) * r, y = pz(isl.z) + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    trace(1.5); ctx.fillStyle = 'rgba(80, 200, 190, 0.22)'; ctx.fill();
    trace(1); ctx.fillStyle = '#c9b985'; ctx.fill();
    ctx.strokeStyle = '#6f9a45'; ctx.lineWidth = 1; ctx.stroke();
  }

  // Paths and building footprints (world map only: too small to read on the minimap).
  if (full && v.ppm >= 0.3) {
    for (const isl of ISLANDS) {
      const lay = islandLayout(isl);
      ctx.strokeStyle = 'rgba(120, 88, 52, 0.75)'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const p of lay.paths) {
        if (p.points.length < 2) continue;
        ctx.lineWidth = Math.max(1, p.width * v.ppm * 0.6);
        ctx.beginPath();
        p.points.forEach((q, i) => (i ? ctx.lineTo(px(q.x), pz(q.z)) : ctx.moveTo(px(q.x), pz(q.z))));
        ctx.stroke();
      }
      for (const st of lay.settlements) for (const b of st.buildings) {
        ctx.save(); ctx.translate(px(b.x), pz(b.z)); ctx.rotate(-b.yaw);
        ctx.fillStyle = b.kind === 'dock' ? '#8a6b44' : b.kind === 'campfire' ? '#e9a24a' : '#5a4630';
        ctx.fillRect(-b.w * v.ppm / 2, -b.d * v.ppm / 2, Math.max(2, b.w * v.ppm), Math.max(2, b.d * v.ppm));
        ctx.restore();
      }
    }
  }

  // Island names.
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  // Names sit in the sea just off the island's north shore (the full map), or off its south shore (the minimap), clear of the icons on the land.
  if (full) {
    const fs = Math.max(11, Math.min(20, 10 + v.ppm * 12));
    ctx.font = `700 ${fs}px Georgia, 'Times New Roman', serif`;
    for (const isl of ISLANDS) {
      const x = px(isl.x), y = pz(isl.z) - shoreRadius(isl, -Math.PI / 2) * 1.12 * v.ppm - 4;
      if (!visible(x, y, 120)) continue;
      const name = isl.name.toUpperCase().split('').join('\u200a');
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(8, 20, 32, 0.8)'; ctx.strokeText(name, x, y);
      ctx.fillStyle = '#fff4d4'; ctx.fillText(name, x, y);
    }
  } else {
    const fs = v.w >= 190 ? 7.5 : v.w >= 120 ? 6.5 : 5.5;
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    for (const isl of ISLANDS) {
      const name = islandLayout(isl).settlements[0]?.name;
      if (!name) continue;
      const w = ctx.measureText(name).width / 2 + 2, x = Math.max(w, Math.min(v.w - w, px(isl.x)));
      const y = Math.min(v.h - 5, pz(isl.z) + shoreRadius(isl, Math.PI / 2) * 1.15 * v.ppm + fs * 0.6);
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(8, 20, 32, 0.85)'; ctx.strokeText(name, x, y);
      ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fillText(name, x, y);
    }
  }
  ctx.textBaseline = 'alphabetic';

  // Static markers, lowest layer first: points of interest, landings, piers, merchants, caves, bosses.
  const markers = mapMarkers();
  const order: MapMarker['kind'][] = ['poi', 'landing', 'pier', 'merchant', 'cave', 'boss'];
  const dock = snap?.you?.dock;
  const label = (text: string, x: number, y: number, color = '#fff') => {
    ctx.font = `600 ${full ? 11 : 8}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6, 16, 26, 0.9)'; ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
  };
  for (const kind of order) {
    for (const m of markers) {
      if (m.kind !== kind) continue;
      if (kind === 'poi' && (!full || v.ppm < 0.5)) continue;
      const x = px(m.x), y = pz(m.z);
      if (!visible(x, y)) continue;
      switch (kind) {
        case 'poi': {
          ctx.fillStyle = POI_COLOR[m.poi ?? ''] ?? '#ddd'; ctx.strokeStyle = 'rgba(6,16,26,0.9)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 3.4, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - 3.4, y); ctx.closePath(); ctx.fill(); ctx.stroke();
          if (v.ppm >= 0.9) label(m.name, x, y + 14, 'rgba(255,255,255,0.88)');
          marks.push({ x, y, r: 7, name: m.name, sub: m.sub });
          break;
        }
        case 'landing': {
          const s = 2.6 * u;
          ctx.fillStyle = MARK_COLOR.landing; ctx.beginPath(); ctx.moveTo(x - s, y + s * 0.77); ctx.lineTo(x, y - s * 1.23); ctx.lineTo(x + s, y + s * 0.77); ctx.closePath(); ctx.fill();
          if (full && v.ppm >= 0.35) label(m.name, x, y + 21, '#ffe2b0');
          marks.push({ x, y, r: 9, name: `${m.name} (landing)`, sub: m.sub });
          break;
        }
        case 'pier': {
          const lit = pierHighlighted(dock, m.islandId);
          if (lit) { ctx.strokeStyle = GOLD; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, 5.2 * u, 0, Math.PI * 2); ctx.stroke(); }
          ctx.strokeStyle = lit ? GOLD : MARK_COLOR.pier; ctx.lineWidth = 1.1 * (full ? 1.3 : 1);
          ctx.beginPath();
          ctx.moveTo(x, y - 3 * u); ctx.lineTo(x, y + 3 * u);
          ctx.moveTo(x - 1.6 * u, y - 1.6 * u); ctx.lineTo(x + 1.6 * u, y - 1.6 * u);
          ctx.moveTo(x - 2.6 * u, y + 1.2 * u); ctx.quadraticCurveTo(x, y + 4.6 * u, x + 2.6 * u, y + 1.2 * u);
          ctx.stroke();
          marks.push({ x, y, r: 9, name: m.name, sub: m.sub });
          break;
        }
        case 'merchant': {
          const r = 3.6 * u;
          ctx.fillStyle = MARK_COLOR.merchant; ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#8a5a00'; ctx.fillRect(x - 0.6 * u, y - 2 * u, 1.2 * u, 4 * u);
          if (full && v.ppm >= 0.5) label('Merchant', x, y - 10 * u, '#ffe9a0');
          marks.push({ x, y, r: 8, name: 'Merchant', sub: m.sub });
          break;
        }
        case 'cave': {
          const r = 4.4 * u;
          ctx.fillStyle = MARK_COLOR.caveRing; ctx.strokeStyle = '#3a2a1c'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = MARK_COLOR.cave;
          ctx.beginPath(); ctx.moveTo(x - r * 0.55, y + r * 0.6); ctx.lineTo(x - r * 0.55, y); ctx.arc(x, y, r * 0.55, Math.PI, 0); ctx.lineTo(x + r * 0.55, y + r * 0.6); ctx.closePath(); ctx.fill();
          if (full && v.ppm >= 0.45) label(m.name, x, y + 14, '#f4e3b8');
          marks.push({ x, y, r: 8, name: m.name, sub: m.sub });
          break;
        }
        case 'boss': {
          const r = 5.4 * u, pulse = 0.5 + 0.5 * Math.sin(now / 420);
          ctx.strokeStyle = `rgba(255, 90, 74, ${0.25 + 0.4 * pulse})`; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(x, y, r + 2.5 * u + pulse * 2.5 * u, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = MARK_COLOR.boss; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.3;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          // skull
          ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y - 0.4 * u, r * 0.55, 0, Math.PI * 2); ctx.fill();
          ctx.fillRect(x - r * 0.3, y + r * 0.1, r * 0.6, r * 0.42);
          ctx.fillStyle = '#5a0f08'; ctx.beginPath(); ctx.arc(x - r * 0.22, y - 0.5 * u, r * 0.15, 0, Math.PI * 2); ctx.arc(x + r * 0.22, y - 0.5 * u, r * 0.15, 0, Math.PI * 2); ctx.fill();
          if (full) label(m.name.split(',')[0]!, x, y - 12 * u, '#ffb0a6');
          marks.push({ x, y, r: 10, name: m.name, sub: m.sub });
          break;
        }
      }
    }
  }

  const you = snap?.you;
  const me = you ? snap?.ships.find((s) => s.id === you.shipId) : undefined;
  const myFaction: FactionId | 'npc' | undefined = me?.faction ?? store.profile?.faction ?? undefined;
  if (!snap) return marks;

  // Harbors
  for (const hb of store.harbors) {
    const c = FACTIONS[hb.faction]?.color ?? '#ccc';
    const r = Math.max(4, hb.radius * v.ppm);
    ctx.fillStyle = hexA(c, 0.28); ctx.strokeStyle = c; ctx.lineWidth = hb.faction === myFaction ? 2 : 1.2;
    ctx.beginPath(); ctx.arc(px(hb.x), pz(hb.z), r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = c; ctx.fillRect(px(hb.x) - 1.5, pz(hb.z) - 1.5, 3, 3);
    if (full) marks.push({ x: px(hb.x), y: pz(hb.z), r: Math.max(8, r), name: `${FACTIONS[hb.faction]?.displayName ?? hb.faction} harbor` });
  }
  // Extraction zones
  for (const ex of snap.extractions) {
    const r = Math.max(4, ex.radius * v.ppm);
    ctx.fillStyle = 'rgba(120, 230, 210, 0.22)'; ctx.strokeStyle = 'rgba(150, 255, 235, 0.9)'; ctx.setLineDash([3, 2]); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(px(ex.x), pz(ex.z), r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    if (full) marks.push({ x: px(ex.x), y: pz(ex.z), r: Math.max(8, r), name: 'Extraction zone' });
  }
  // Wrecks
  ctx.strokeStyle = 'rgba(200, 170, 120, 0.85)'; ctx.lineWidth = 1.4;
  for (const w of snap.wrecks) {
    const x = px(w.x), y = pz(w.z), d = 2.6 * u;
    ctx.globalAlpha = 0.4 + 0.6 * w.remaining;
    ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke();
    if (full) marks.push({ x, y, r: 8, name: 'Wreck' });
  }
  ctx.globalAlpha = 1;
  // Chests
  for (const c of snap.chests) {
    const x = px(c.x), y = pz(c.z);
    ctx.fillStyle = GOLD; ctx.strokeStyle = '#6b4a12'; ctx.lineWidth = 1;
    ctx.fillRect(x - 2.5 * u, y - 2 * u, 5 * u, 4 * u); ctx.strokeRect(x - 2.5 * u, y - 2 * u, 5 * u, 4 * u);
    if (full) marks.push({ x, y, r: 8, name: 'Treasure chest' });
  }
  // Merchant ships (gold coin)
  for (const m of snap.merchants) {
    const x = px(m.x), y = pz(m.z);
    ctx.fillStyle = GOLD; ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(x, y, 3.6 * u, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#8a5a00'; ctx.fillRect(x - 0.6 * u, y - 2 * u, 1.2 * u, 4 * u);
    if (full) marks.push({ x, y, r: 9, name: 'Merchant ship' });
  }
  // Other ships
  for (const s of snap.ships) {
    if (me && s.id === me.id) continue;
    const x = px(s.x), y = pz(s.z);
    ctx.globalAlpha = s.sinking ? 0.35 : 1;
    if (s.isNpc || s.faction === 'npc') shipArrow(ctx, x, y, s.heading, 4 * u, NPC, 'rgba(0,0,0,0.6)');
    else if (s.faction === myFaction) shipArrow(ctx, x, y, s.heading, 4.4 * u, FACTIONS[s.faction].color, '#fff');
    else {
      ctx.strokeStyle = ENEMY; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(x, y, 6 * u, 0, Math.PI * 2); ctx.stroke();
      shipArrow(ctx, x, y, s.heading, 4 * u, ENEMY, '#2a0000');
    }
  }
  ctx.globalAlpha = 1;

  // You: the walker when you are ashore, the ship always (largest, with a halo).
  const walker = getOnFoot()?.walker() ?? null;
  if (me) {
    const x = px(me.x), y = pz(me.z), s = walker ? 0.7 : 1;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)'; ctx.beginPath(); ctx.arc(x, y, 9 * u * s, 0, Math.PI * 2); ctx.fill();
    const col = me.faction !== 'npc' ? FACTIONS[me.faction].color : '#fff';
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(me.heading) * 16 * u * s, y + Math.cos(me.heading) * 16 * u * s); ctx.stroke();
    shipArrow(ctx, x, y, me.heading, 6 * u * s, '#ffffff', col, 2);
    if (full) marks.push({ x, y, r: 10, name: walker ? 'Your ship' : 'You', sub: 'Your ship' });
  }
  if (walker) {
    const x = px(walker.x), y = pz(walker.z), pulse = 0.5 + 0.5 * Math.sin(now / 300);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.14 + 0.14 * pulse})`; ctx.beginPath(); ctx.arc(x, y, (8 + 3 * pulse) * u, 0, Math.PI * 2); ctx.fill();
    shipArrow(ctx, x, y, walker.facing, 5.4 * u, '#ffe27a', '#3a2a00', 1.6);
    if (full) marks.push({ x, y, r: 10, name: 'You', sub: 'On foot' });
  }

  // Compass: a small N on the minimap; a rose and a scale bar on the world map.
  if (full) {
    compassRose(ctx, v.w - 52, v.h - 52, 30);
    scaleBar(ctx, 16, v.h - 18, v.ppm);
  } else {
    ctx.font = '700 9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(8, 20, 32, 0.7)'; ctx.beginPath(); ctx.arc(v.w - 11, 11, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd9d4'; ctx.fillText('N', v.w - 11, 11.5); ctx.textBaseline = 'alphabetic';
    ctx.beginPath(); ctx.moveTo(v.w - 11, 1.5); ctx.lineTo(v.w - 13.5, 5); ctx.lineTo(v.w - 8.5, 5); ctx.closePath(); ctx.fillStyle = '#ff7a6a'; ctx.fill();
  }

  // Frame
  ctx.strokeStyle = 'rgba(201, 162, 74, 0.9)'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, v.w - 2, v.h - 2);
  return marks;
}

function compassRose(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(8, 20, 32, 0.72)'; ctx.beginPath(); ctx.arc(0, 0, r + 8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(201, 162, 74, 0.9)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(0, 0, r + 8, 0, Math.PI * 2); ctx.stroke();
  for (const [a, main] of [[0, true], [Math.PI / 2, false], [Math.PI, false], [-Math.PI / 2, false]] as const) {
    ctx.save(); ctx.rotate(a);
    ctx.fillStyle = main ? '#ff7a6a' : '#e9dcb8';
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.2, 0); ctx.lineTo(-r * 0.2, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.font = '700 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff4d4';
  ctx.fillText('N', 0, -r - 1); ctx.fillText('S', 0, r + 1.5); ctx.fillText('E', r + 1, 0.5); ctx.fillText('W', -r - 1, 0.5);
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
}

function scaleBar(ctx: CanvasRenderingContext2D, x: number, y: number, ppm: number): void {
  const nice = [50, 100, 200, 250, 500, 1000].find((m) => m * ppm >= 70) ?? 1000, len = nice * ppm;
  ctx.fillStyle = 'rgba(8, 20, 32, 0.72)'; ctx.fillRect(x - 6, y - 16, len + 12, 26);
  ctx.strokeStyle = '#fff4d4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x, y); ctx.lineTo(x + len, y); ctx.lineTo(x + len, y - 4); ctx.stroke();
  ctx.font = '600 10px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff4d4'; ctx.fillText(`${nice} m`, x, y - 7);
}

/** Arrow pointing along heading (forward = (sin h, cos h) → canvas (x, y)). */
export function shipArrow(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number, size: number, fill: string, stroke: string, lw = 1): void {
  const fx = Math.sin(heading), fy = Math.cos(heading);
  const rx = -fy, ry = fx;
  ctx.beginPath();
  ctx.moveTo(x + fx * size * 1.4, y + fy * size * 1.4);
  ctx.lineTo(x - fx * size + rx * size * 0.85, y - fy * size + ry * size * 0.85);
  ctx.lineTo(x - fx * size * 0.45, y - fy * size * 0.45);
  ctx.lineTo(x - fx * size - rx * size * 0.85, y - fy * size - ry * size * 0.85);
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke();
}

function hexA(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return `rgba(200,200,200,${a})`;
  return `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${a})`;
}
