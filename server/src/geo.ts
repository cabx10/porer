import { Router } from "express";
import fs from "fs";
import path from "path";
import { prisma } from "./db";
import { asyncHandler } from "./middleware/errorHandler";
import { validateGeoNeighborhoodsQuery } from "./validation";

export const geoRouter = Router();

const cacheDir = path.join(process.cwd(), "data");
if (!fs.existsSync(cacheDir)) {
  fs.mkdirSync(cacheDir, { recursive: true });
}
const cacheFile = path.join(cacheDir, "geo_cache.json");
const localAdanaFile = path.join(cacheDir, "adana_neighborhoods.json");

interface GeoResult {
  name: string;
  district?: string;
  center?: { lat: number; lng: number };
  paths: Array<Array<{ lat: number; lng: number }>>;
}

interface LocalNeighborhoodRecord {
  name: string;
  district: string;
  center: { lat: number; lng: number };
  paths: Array<Array<{ lat: number; lng: number }>>;
}

/** Turkish-aware name normalizer that strips neighborhood suffixes and folds diacritics. */
function normalizeGeoKey(value: string): string {
  return value
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr-TR")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/â/g, "a")
    .replace(/î/g, "i")
    .replace(/û/g, "u")
    .replace(/\b(mahallesi|mahalle|mah|mh|koyu)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const compactKey = (value: string) => normalizeGeoKey(value).replace(/\s+/g, "");

/** Colloquial / alternate neighborhood names mapped to official ttezer dataset keys. */
const ADANA_ALIASES: Record<string, string> = {
  "yuregir::pttevleri": "yuregir::ptt",
  "yuregir::selahaddineyyubi": "yuregir::selahattineyyubi",
  "seyhan::bahcesehri": "seyhan::bahcesehir",
  "cukurova::belediyeevleri": "cukurova::belediyeevleri",
};

// Local verified Adana neighborhood boundaries (synced from ttezer/turkiye-harita-verisi)
let localMtimeMs = 0;
let byDistrictAndName = new Map<string, LocalNeighborhoodRecord>();
let byName = new Map<string, LocalNeighborhoodRecord[]>();

function ensureLocalAdanaLoaded() {
  if (!fs.existsSync(localAdanaFile)) return;
  try {
    const stat = fs.statSync(localAdanaFile);
    if (stat.mtimeMs === localMtimeMs && byDistrictAndName.size > 0) return;

    const parsed = JSON.parse(fs.readFileSync(localAdanaFile, "utf8")) as {
      neighborhoods?: LocalNeighborhoodRecord[];
    };
    const list = Array.isArray(parsed.neighborhoods) ? parsed.neighborhoods : [];

    const nextByDistrict = new Map<string, LocalNeighborhoodRecord>();
    const nextByName = new Map<string, LocalNeighborhoodRecord[]>();

    for (const item of list) {
      if (!item.district || !item.name || !Array.isArray(item.paths) || item.paths.length === 0) continue;
      const dKey = compactKey(item.district);
      const nKey = normalizeGeoKey(item.name);
      const nCompact = compactKey(item.name);

      nextByDistrict.set(`${dKey}::${nKey}`, item);
      nextByDistrict.set(`${dKey}::${nCompact}`, item);

      for (const k of new Set([nKey, nCompact])) {
        const arr = nextByName.get(k);
        if (arr) arr.push(item);
        else nextByName.set(k, [item]);
      }
    }

    byDistrictAndName = nextByDistrict;
    byName = nextByName;
    localMtimeMs = stat.mtimeMs;
    console.log(`Loaded ${list.length} local Adana neighborhood boundaries.`);
  } catch (err) {
    console.error("Failed to load local Adana neighborhood boundaries:", err);
  }
}

ensureLocalAdanaLoaded();

function findLocalAdanaNeighborhoods(name: string, districtsList: string[]): LocalNeighborhoodRecord[] {
  ensureLocalAdanaLoaded();
  if (byDistrictAndName.size === 0) return [];

  const nKey = normalizeGeoKey(name);
  const nCompact = compactKey(name);
  if (!nKey && !nCompact) return [];

  // 1. When district(s) are selected, return matches from ALL selected districts
  if (districtsList.length > 0) {
    const matches: LocalNeighborhoodRecord[] = [];
    const seenDistricts = new Set<string>();
    for (const d of districtsList) {
      const dKey = compactKey(d);
      if (seenDistricts.has(dKey)) continue;
      const aliased = ADANA_ALIASES[`${dKey}::${nCompact}`];
      const match =
        (aliased ? byDistrictAndName.get(aliased) : undefined) ??
        byDistrictAndName.get(`${dKey}::${nKey}`) ??
        byDistrictAndName.get(`${dKey}::${nCompact}`);
      if (match) {
        matches.push(match);
        seenDistricts.add(dKey);
      }
    }
    return matches;
  }

  // 2. No district selected: check aliases first, then return all matching neighborhoods across Adana
  const aliasMatches: LocalNeighborhoodRecord[] = [];
  for (const [aliasKey, targetKey] of Object.entries(ADANA_ALIASES)) {
    if (aliasKey.endsWith(`::${nCompact}`)) {
      const aliasMatch = byDistrictAndName.get(targetKey);
      if (aliasMatch) aliasMatches.push(aliasMatch);
    }
  }
  if (aliasMatches.length > 0) return aliasMatches;

  const candidates = byName.get(nKey) ?? byName.get(nCompact);
  return candidates ? [...candidates] : [];
}

let memoryCache: Record<string, GeoResult> = {};
if (fs.existsSync(cacheFile)) {
  try {
    memoryCache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  } catch (err) {
    console.error("Failed to read geo cache:", err);
  }
}

function saveCache() {
  try {
    fs.writeFileSync(cacheFile, JSON.stringify(memoryCache, null, 2), "utf8");
  } catch (err) {
    console.error("Failed to save geo cache:", err);
  }
}

// Generate an approximate circular polygon around a center point
function generateCirclePolygon(center: { lat: number; lng: number }, radiusMeters: number = 700): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  const numPoints = 16;
  const earthRadius = 6378137;
  const dLat = (radiusMeters / earthRadius) * (180 / Math.PI);
  const dLng = dLat / Math.cos((center.lat * Math.PI) / 180);

  for (let i = 0; i < numPoints; i++) {
    const angle = (i * 2 * Math.PI) / numPoints;
    points.push({
      lat: Math.round((center.lat + dLat * Math.sin(angle)) * 100000) / 100000,
      lng: Math.round((center.lng + dLng * Math.cos(angle)) * 100000) / 100000,
    });
  }
  // close polygon
  points.push(points[0]);
  return points;
}

geoRouter.get(
  "/neighborhoods",
  asyncHandler(async (req, res) => {
    const { namesList, district, districtsList, city } = validateGeoNeighborhoodsQuery(
      req.query as Record<string, unknown>
    );
    if (namesList.length === 0) {
      return res.json([]);
    }

    const isAdana = compactKey(city) === "adana";
    const results: GeoResult[] = [];
    let cacheUpdated = false;

    for (const name of namesList) {
      // 0. Local verified Adana dataset (instant, zero external API calls, multi-district aware)
      if (isAdana) {
        const locals = findLocalAdanaNeighborhoods(name, districtsList);
        if (locals.length > 0) {
          for (const local of locals) {
            results.push({
              name,
              district: local.district,
              center: local.center,
              paths: local.paths,
            });
          }
          continue;
        }
      }

      const cacheKey = `${city}_${district || ""}_${name}`.toLowerCase();
      const altCacheKey = `${city}__${name}`.toLowerCase();
      if (memoryCache[cacheKey]) {
        results.push(memoryCache[cacheKey]);
        continue;
      }
      if (!district && memoryCache[altCacheKey]) {
        results.push(memoryCache[altCacheKey]);
        continue;
      }

      // 1. Try Nominatim fallback
      try {
        const queryStr = `${name}, ${district ? district + ", " : ""}${city}, Turkey`;
        const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(queryStr)}&format=geojson&polygon_geojson=1&limit=1`;

        const response = await fetch(url, {
          headers: { "User-Agent": "PorerRealEstate/1.0" },
        });
        if (response.ok) {
          const data = await response.json();
          const feature = data.features && data.features[0];

          if (feature && feature.geometry) {
            const geom = feature.geometry;
            const paths: Array<Array<{ lat: number; lng: number }>> = [];

            if (geom.type === "Polygon") {
              const ring = geom.coordinates[0].map(([lng, lat]: [number, number]) => ({ lat, lng }));
              paths.push(ring);
            } else if (geom.type === "MultiPolygon") {
              for (const poly of geom.coordinates) {
                const ring = poly[0].map(([lng, lat]: [number, number]) => ({ lat, lng }));
                paths.push(ring);
              }
            }

            let center: { lat: number; lng: number } | undefined;
            if (feature.bbox && feature.bbox.length === 4) {
              center = {
                lng: (feature.bbox[0] + feature.bbox[2]) / 2,
                lat: (feature.bbox[1] + feature.bbox[3]) / 2,
              };
            }

            if (paths.length === 0 && feature.bbox && feature.bbox.length === 4) {
              const [minLng, minLat, maxLng, maxLat] = feature.bbox;
              paths.push([
                { lat: minLat, lng: minLng },
                { lat: minLat, lng: maxLng },
                { lat: maxLat, lng: maxLng },
                { lat: maxLat, lng: minLng },
                { lat: minLat, lng: minLng },
              ]);
            }

            if (paths.length > 0) {
              if (!center && paths[0].length > 0) {
                center = paths[0][0];
              }
              const item: GeoResult = { name, district, center, paths };
              memoryCache[cacheKey] = item;
              if (!district) memoryCache[altCacheKey] = item;
              cacheUpdated = true;
              results.push(item);
              continue;
            }
          }
        }
      } catch (err) {
        console.error(`Error querying Nominatim for ${name}:`, err);
      }

      // 2. Try Photon fallback
      try {
        const photonQuery = `${name} ${district ? district + " " : ""}${city}`;
        const pUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(photonQuery)}&limit=1`;
        const pRes = await fetch(pUrl);
        if (pRes.ok) {
          const pData = await pRes.json();
          const feat = pData.features && pData.features[0];
          if (feat && feat.geometry) {
            let center: { lat: number; lng: number } | undefined;
            if (feat.geometry.type === "Point" && Array.isArray(feat.geometry.coordinates)) {
              center = { lat: feat.geometry.coordinates[1], lng: feat.geometry.coordinates[0] };
            }
            const paths: Array<Array<{ lat: number; lng: number }>> = [];
            if (feat.properties && feat.properties.extent && feat.properties.extent.length === 4) {
              const [minLng, maxLat, maxLng, minLat] = feat.properties.extent;
              paths.push([
                { lat: minLat, lng: minLng },
                { lat: minLat, lng: maxLng },
                { lat: maxLat, lng: maxLng },
                { lat: maxLat, lng: minLng },
                { lat: minLat, lng: minLng },
              ]);
              if (!center) {
                center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
              }
            } else if (center) {
              paths.push(generateCirclePolygon(center, 700));
            }

            if (paths.length > 0 && center) {
              const item: GeoResult = { name, district, center, paths };
              memoryCache[cacheKey] = item;
              if (!district) memoryCache[altCacheKey] = item;
              cacheUpdated = true;
              results.push(item);
              continue;
            }
          }
        }
      } catch (err) {
        console.error(`Error querying Photon for ${name}:`, err);
      }

      // 3. Fallback: Check listings table for coordinates of this neighborhood
      try {
        const listing = await prisma.listing.findFirst({
          where: {
            city,
            ...(district ? { district } : {}),
            neighborhood: { contains: name.replace(" Mahallesi", "") },
          },
          select: { lat: true, lng: true },
        });

        if (listing && listing.lat && listing.lng) {
          const center = { lat: listing.lat, lng: listing.lng };
          const paths = [generateCirclePolygon(center, 700)];
          const item: GeoResult = { name, district, center, paths };
          memoryCache[cacheKey] = item;
          if (!district) memoryCache[altCacheKey] = item;
          cacheUpdated = true;
          results.push(item);
          continue;
        }
      } catch (err) {
        console.error(`Error querying listing fallback for ${name}:`, err);
      }
    }

    if (cacheUpdated) saveCache();
    res.json(results);
  })
);
