/**
 * Builds Adana's district outlines from the neighborhood boundaries in
 * server/data/adana_neighborhoods.json, so the red district lines on the map
 * always match the green neighborhood shapes.
 *
 * Each district outline is the union of its own neighborhoods: the polygons are
 * drawn onto a fine grid (~40 m cells), small gaps between neighbors are closed,
 * the outer edge is traced and then simplified.
 *
 * Writes client/src/utils/adanaDistrictsGeo.ts (run from the server folder on the host):
 *   cd server && npx tsx scripts/build-adana-districts.ts
 * Run it again after `npm run sync-geo` updates the neighborhood data.
 */
import fs from "fs";
import path from "path";

interface LatLng {
  lat: number;
  lng: number;
}
interface NeighborhoodRecord {
  name: string;
  district: string;
  paths: LatLng[][];
}

const CELL_DEG = 0.0004; // grid cell size (~44 m north-south, ~36 m east-west in Adana)
const CLOSE_CELLS = 2; // closes gaps up to ~4 cells wide between neighbouring shapes
const MIN_ISLAND_CELLS = 30; // drops specks smaller than ~0.05 km²
const SIMPLIFY_DEG = 0.00025; // ~25 m Douglas-Peucker tolerance for the traced outline

const round5 = (n: number) => Math.round(n * 100000) / 100000;

/** Marks every grid cell whose centre lies inside the ring (even-odd scanline fill). */
function fillRing(grid: Uint8Array, w: number, h: number, ring: LatLng[], minLat: number, minLng: number) {
  const ys = ring.map((p) => (p.lat - minLat) / CELL_DEG);
  const xs = ring.map((p) => (p.lng - minLng) / CELL_DEG);
  const yMin = Math.max(0, Math.floor(Math.min(...ys)));
  const yMax = Math.min(h - 1, Math.ceil(Math.max(...ys)));
  for (let row = yMin; row <= yMax; row++) {
    const cy = row + 0.5;
    const crossings: number[] = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      if (ys[i] > cy !== ys[j] > cy) {
        crossings.push(xs[i] + ((cy - ys[i]) / (ys[j] - ys[i])) * (xs[j] - xs[i]));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, Math.ceil(crossings[k] - 0.5));
      const to = Math.min(w - 1, Math.floor(crossings[k + 1] - 0.5));
      for (let col = from; col <= to; col++) grid[row * w + col] = 1;
    }
  }
}

/** Square dilation (value=1) or erosion (value=0) with the given radius. */
function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  const target = dilate ? 1 : 0;
  // horizontal pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx;
        const s = xx < 0 || xx >= w ? 0 : src[y * w + xx];
        if (s === target) {
          v = target;
          break;
        }
      }
      tmp[y * w + x] = v;
    }
  }
  // vertical pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = dilate ? 0 : 1;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        const s = yy < 0 || yy >= h ? 0 : tmp[yy * w + x];
        if (s === target) {
          v = target;
          break;
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Fills enclosed holes and removes tiny islands. */
function cleanUp(grid: Uint8Array, w: number, h: number) {
  // Flood the empty area from the border; empty cells not reached are holes.
  const outside = new Uint8Array(grid.length);
  const stack: number[] = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop()!;
    if (outside[i] || grid[i]) continue;
    outside[i] = 1;
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (y > 0) stack.push(i - w);
    if (y < h - 1) stack.push(i + w);
  }
  for (let i = 0; i < grid.length; i++) if (!grid[i] && !outside[i]) grid[i] = 1;

  // Remove filled components that are too small to matter.
  const seen = new Uint8Array(grid.length);
  for (let start = 0; start < grid.length; start++) {
    if (!grid[start] || seen[start]) continue;
    const comp: number[] = [];
    const st = [start];
    seen[start] = 1;
    while (st.length) {
      const i = st.pop()!;
      comp.push(i);
      const x = i % w;
      const y = (i - x) / w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const n of nb) {
        if (n >= 0 && grid[n] && !seen[n]) {
          seen[n] = 1;
          st.push(n);
        }
      }
    }
    if (comp.length < MIN_ISLAND_CELLS) for (const i of comp) grid[i] = 0;
  }
}

/**
 * Traces the outer edges of the filled cells into closed loops of grid-corner points.
 * Edges run with the filled cell on their left; at pinch points the left-most turn is taken.
 */
function traceLoops(grid: Uint8Array, w: number, h: number): Array<Array<[number, number]>> {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : grid[y * w + x]);
  const key = (x: number, y: number) => y * (w + 1) + x;
  const outgoing = new Map<number, Array<[number, number, number, number]>>();
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const k = key(x1, y1);
    const list = outgoing.get(k);
    const e: [number, number, number, number] = [x1, y1, x2, y2];
    if (list) list.push(e);
    else outgoing.set(k, [e]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y); // bottom edge, heading east
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1); // right edge, heading north
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1); // top edge, heading west
      if (!at(x - 1, y)) add(x, y + 1, x, y); // left edge, heading south
    }
  }

  const loops: Array<Array<[number, number]>> = [];
  const take = (k: number, dx: number, dy: number) => {
    const list = outgoing.get(k);
    if (!list || list.length === 0) return null;
    let idx = 0;
    if (list.length > 1) {
      // prefer turning left, then straight, then right
      const score = (e: [number, number, number, number]) => {
        const ndx = e[2] - e[0];
        const ndy = e[3] - e[1];
        const cross = dx * ndy - dy * ndx;
        return cross > 0 ? 0 : cross === 0 ? 1 : 2;
      };
      idx = list.reduce((best, e, i) => (score(e) < score(list[best]) ? i : best), 0);
    }
    const [e] = list.splice(idx, 1);
    if (list.length === 0) outgoing.delete(k);
    return e;
  };

  while (outgoing.size) {
    const firstKey = outgoing.keys().next().value as number;
    let e = take(firstKey, 0, 0)!;
    const loop: Array<[number, number]> = [[e[0], e[1]]];
    const startKey = key(e[0], e[1]);
    for (;;) {
      loop.push([e[2], e[3]]);
      const k = key(e[2], e[3]);
      if (k === startKey) break;
      const next = take(k, e[2] - e[0], e[3] - e[1]);
      if (!next) break;
      e = next;
    }
    loops.push(loop);
  }
  return loops;
}

/** Signed area (positive = counter-clockwise in x/y grid space). */
const signedArea = (pts: Array<[number, number]>) =>
  pts.reduce((s, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;

function douglasPeucker(points: LatLng[], eps: number): LatLng[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = points[s];
    const b = points[e];
    const dx = b.lng - a.lng;
    const dy = b.lat - a.lat;
    const len = Math.hypot(dx, dy);
    let best = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const p = points[i];
      const d =
        len === 0
          ? Math.hypot(p.lng - a.lng, p.lat - a.lat)
          : Math.abs(dy * p.lng - dx * p.lat + b.lng * a.lat - b.lat * a.lng) / len;
      if (d > best) {
        best = d;
        idx = i;
      }
    }
    if (best > eps && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function buildDistrict(neighborhoods: NeighborhoodRecord[]): LatLng[][] {
  const all = neighborhoods.flatMap((n) => n.paths.flat());
  const pad = (CLOSE_CELLS + 3) * CELL_DEG;
  const minLat = Math.min(...all.map((p) => p.lat)) - pad;
  const minLng = Math.min(...all.map((p) => p.lng)) - pad;
  const maxLat = Math.max(...all.map((p) => p.lat)) + pad;
  const maxLng = Math.max(...all.map((p) => p.lng)) + pad;
  const w = Math.ceil((maxLng - minLng) / CELL_DEG);
  const h = Math.ceil((maxLat - minLat) / CELL_DEG);

  let grid: Uint8Array = new Uint8Array(w * h);
  for (const n of neighborhoods) for (const ring of n.paths) fillRing(grid, w, h, ring, minLat, minLng);
  grid = morph(morph(grid, w, h, CLOSE_CELLS, true), w, h, CLOSE_CELLS, false);
  cleanUp(grid, w, h);

  return traceLoops(grid, w, h)
    .filter((loop) => signedArea(loop) > 0) // outer edges only (holes were filled)
    .sort((a, b) => signedArea(b) - signedArea(a))
    .map((loop) => {
      // Use the midpoint of each grid edge: this turns the cell staircase into smooth diagonals.
      const corners = loop.slice(0, -1);
      const pts = corners.map(([x, y], i) => {
        const [nx, ny] = corners[(i + 1) % corners.length];
        return { lat: minLat + ((y + ny) / 2) * CELL_DEG, lng: minLng + ((x + nx) / 2) * CELL_DEG };
      });
      const simplified = douglasPeucker([...pts, pts[0]], SIMPLIFY_DEG);
      return simplified.map((p) => ({ lat: round5(p.lat), lng: round5(p.lng) }));
    })
    .filter((ring) => ring.length >= 4);
}

function main() {
  const dataFile = path.join(process.cwd(), "data", "adana_neighborhoods.json");
  const { neighborhoods } = JSON.parse(fs.readFileSync(dataFile, "utf8")) as { neighborhoods: NeighborhoodRecord[] };

  const byDistrict = new Map<string, NeighborhoodRecord[]>();
  for (const n of neighborhoods) {
    const list = byDistrict.get(n.district);
    if (list) list.push(n);
    else byDistrict.set(n.district, [n]);
  }

  const result: Record<string, LatLng[][]> = {};
  for (const district of [...byDistrict.keys()].sort((a, b) => a.localeCompare(b, "tr"))) {
    result[district] = buildDistrict(byDistrict.get(district)!);
    const points = result[district].reduce((s, r) => s + r.length, 0);
    console.log(`${district}: ${result[district].length} parça, ${points} nokta`);
  }

  const outFile = path.resolve(process.cwd(), "..", "client", "src", "utils", "adanaDistrictsGeo.ts");
  const header =
    "// Generated by server/scripts/build-adana-districts.ts from server/data/adana_neighborhoods.json.\n" +
    "// Each district outline is the union of its neighborhoods. Do not edit by hand.\n";
  fs.writeFileSync(
    outFile,
    `${header}export const adanaDistrictsGeo: Record<string, Array<Array<{ lat: number; lng: number }>>> = ${JSON.stringify(result)};\n`,
    "utf8"
  );
  console.log(`Wrote ${outFile}`);
}

main();
