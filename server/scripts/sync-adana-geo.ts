/**
 * Downloads Adana's 15 district neighborhood boundary GeoJSON files from
 * https://github.com/ttezer/turkiye-harita-verisi, simplifies polygons with
 * Douglas-Peucker (~12m tolerance) for fast rendering, and writes:
 *   1. server/data/adana_neighborhoods.json
 *   2. client/src/utils/locations.ts (when run from host where ../client exists)
 *
 * Usage:
 *   Host (updates both server JSON and client locations.ts):
 *     cd server && node scripts/sync-adana-geo.ts
 *   Docker (updates server JSON):
 *     docker compose exec api npm run sync-geo
 */
import fs from "fs";
import path from "path";

const BASE_URL =
  "https://raw.githubusercontent.com/ttezer/turkiye-harita-verisi/master/dist/geojson/mahalle-geometrileri-by-district-v2";

const ADANA_DISTRICT_FILES = Array.from({ length: 15 }, (_, i) => {
  const num = String(i + 1).padStart(3, "0");
  return `TR-D-01-${num}.geojson`;
});

// ~0.00012 deg ≈ 12 meters: preserves clean visual borders while cutting JSON size ~65-75%
const SIMPLIFY_EPSILON = 0.00012;

interface LatLng {
  lat: number;
  lng: number;
}

export interface AdanaNeighborhoodRecord {
  name: string;
  district: string;
  center: LatLng;
  paths: LatLng[][];
}

interface GeoJsonFeature {
  properties?: {
    district_name?: string;
    name?: string;
    source_raw_name?: string;
  };
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
}

const round5 = (n: number) => Math.round(n * 100000) / 100000;

function perpendicularDistance(pt: LatLng, start: LatLng, end: LatLng): number {
  const dx = end.lng - start.lng;
  const dy = end.lat - start.lat;
  if (dx === 0 && dy === 0) {
    return Math.hypot(pt.lng - start.lng, pt.lat - start.lat);
  }
  const num = Math.abs(dy * pt.lng - dx * pt.lat + end.lng * start.lat - end.lat * start.lng);
  return num / Math.hypot(dx, dy);
}

function douglasPeucker(points: LatLng[], epsilon: number): LatLng[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let maxIdx = 0;
  const end = points.length - 1;

  for (let i = 1; i < end; i++) {
    const dist = perpendicularDistance(points[i], points[0], points[end]);
    if (dist > maxDist) {
      maxDist = dist;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = douglasPeucker(points.slice(0, maxIdx + 1), epsilon);
    const right = douglasPeucker(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[end]];
}

function simplifyClosedRing(ring: LatLng[], epsilon: number): LatLng[] {
  if (ring.length <= 5) return ring;
  // Open the ring, simplify, and re-close
  const isClosed =
    ring[0].lat === ring[ring.length - 1].lat && ring[0].lng === ring[ring.length - 1].lng;
  const open = isClosed ? ring.slice(0, -1) : ring;
  const simplified = douglasPeucker(open, epsilon);
  if (simplified.length < 3) return ring;
  return [...simplified, simplified[0]];
}

function extractPathsAndCenter(geometry: GeoJsonFeature["geometry"]): {
  paths: LatLng[][];
  center: LatLng;
} | null {
  if (!geometry || !geometry.type || !geometry.coordinates) return null;

  const paths: LatLng[][] = [];
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  const convertRing = (ring: [number, number][]): LatLng[] => {
    const out: LatLng[] = [];
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lng = round5(Number(pt[0]));
      const lat = round5(Number(pt[1]));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      out.push({ lat, lng });
    }
    return simplifyClosedRing(out, SIMPLIFY_EPSILON);
  };

  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates as [number, number][][];
    if (rings[0]) {
      const converted = convertRing(rings[0]);
      if (converted.length >= 3) paths.push(converted);
    }
  } else if (geometry.type === "MultiPolygon") {
    const polys = geometry.coordinates as [number, number][][][];
    for (const poly of polys) {
      if (poly[0]) {
        const converted = convertRing(poly[0]);
        if (converted.length >= 3) paths.push(converted);
      }
    }
  }

  if (paths.length === 0 || !Number.isFinite(minLat)) return null;

  return {
    paths,
    center: {
      lat: round5((minLat + maxLat) / 2),
      lng: round5((minLng + maxLng) / 2),
    },
  };
}

function formatNeighborhoodLabel(district: string, rawName: string): string {
  const trimmed = rawName.trim();
  // Display official "P.t.t" in Yüreğir under its widely used name (matched by alias in geo.ts)
  if (district === "Yüreğir" && /^p\.?t\.?t\.?$/i.test(trimmed)) {
    return "PTT Evleri Mahallesi";
  }
  if (/^yeni$/i.test(trimmed)) {
    return "Yeni Mahalle";
  }
  if (/\b(mahallesi|mahalle)\b/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed} Mahallesi`;
}

async function main() {
  const records: AdanaNeighborhoodRecord[] = [];
  const districtMap: Record<string, Set<string>> = {};

  console.log(`Fetching ${ADANA_DISTRICT_FILES.length} Adana district GeoJSON files from ttezer/turkiye-harita-verisi...`);

  for (const file of ADANA_DISTRICT_FILES) {
    const url = `${BASE_URL}/${file}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "PorerRealEstate/1.0" },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch ${file}: HTTP ${res.status}`);
    }

    const fc = (await res.json()) as { features?: GeoJsonFeature[] };
    const features = Array.isArray(fc.features) ? fc.features : [];

    for (const feat of features) {
      const district = feat.properties?.district_name?.trim();
      const name = feat.properties?.name?.trim() || feat.properties?.source_raw_name?.trim();
      if (!district || !name) continue;

      const parsed = extractPathsAndCenter(feat.geometry);
      if (!parsed) continue;

      records.push({
        name,
        district,
        center: parsed.center,
        paths: parsed.paths,
      });

      if (!districtMap[district]) districtMap[district] = new Set();
      districtMap[district].add(formatNeighborhoodLabel(district, name));
    }

    process.stdout.write(".");
  }
  console.log("");

  // Keep Turgut Özal Mahallesi under Çukurova for compatibility with existing demo listings
  if (districtMap["Çukurova"]) {
    districtMap["Çukurova"].add("Turgut Özal Mahallesi");
  }

  const outDir = path.join(process.cwd(), "data");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "adana_neighborhoods.json");

  const payload = {
    source: "https://github.com/ttezer/turkiye-harita-verisi",
    province: "Adana",
    syncedAt: new Date().toISOString(),
    count: records.length,
    neighborhoods: records,
  };

  fs.writeFileSync(outFile, JSON.stringify(payload), "utf8");
  const sizeKb = Math.round(fs.statSync(outFile).size / 1024);
  console.log(`Saved ${records.length} simplified neighborhoods across ${Object.keys(districtMap).length} districts to ${outFile} (${sizeKb} KB).`);

  // Build sorted locationData object for client/src/utils/locations.ts
  const sortedAdana: Record<string, string[]> = {};
  for (const district of Object.keys(districtMap).sort((a, b) => a.localeCompare(b, "tr"))) {
    sortedAdana[district] = Array.from(districtMap[district]).sort((a, b) => a.localeCompare(b, "tr"));
  }

  const locationsContent =
    `// Auto-synced from https://github.com/ttezer/turkiye-harita-verisi (Adana 15/15 districts)\n` +
    `export const locationData: Record<string, Record<string, string[]>> = ${JSON.stringify({ Adana: sortedAdana }, null, 2)};\n`;

  const clientLocationsFile = path.resolve(process.cwd(), "..", "client", "src", "utils", "locations.ts");
  if (fs.existsSync(path.dirname(clientLocationsFile))) {
    fs.writeFileSync(clientLocationsFile, locationsContent, "utf8");
    console.log(`Updated ${clientLocationsFile} with all ${Object.keys(sortedAdana).length} Adana districts.`);
  } else {
    const fallbackLocations = path.join(outDir, "locations.ts");
    fs.writeFileSync(fallbackLocations, locationsContent, "utf8");
    console.log(`Client directory not mounted here; wrote ${fallbackLocations} (copy to client/src/utils/locations.ts or run on host).`);
  }
}

main().catch((err) => {
  console.error("Sync failed:", err);
  process.exit(1);
});
