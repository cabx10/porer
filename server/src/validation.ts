import { AppError, parseNonNegativeInt, parsePositiveInt } from "./middleware/errorHandler";

const MAX_PRICE = 100_000_000;
const MAX_AREA = 1_000_000;
const MAX_ROOMS = 100;
const MAX_TITLE_LENGTH = 150;
const MIN_TITLE_LENGTH = 5;
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_LOCATION_LENGTH = 100;
const MAX_ADDRESS_LENGTH = 300;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_GEO_NAMES = 30;
const MAX_NAME_LENGTH = 100;
const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 24;

const TR_PHONE_FORMAT = /^\+90 \(5\d{2}\) \d{3} \d{2} \d{2}$/;
const TR_GSM_PREFIX = /^5(?:0[1567]|1[06]|24|3\d|4\d|5[1-59]|61)/;

export function isValidEmailFormat(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254 || /\s/.test(trimmed)) return false;
  const parts = trimmed.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!/^[a-zA-Z0-9._%+-]+$/.test(local)) return false;
  if (!domain || domain.length < 3 || domain.length > 253) return false;
  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  const labelRe = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
  if (!labels.every((l) => labelRe.test(l))) return false;
  const tld = labels[labels.length - 1];
  if (!/^[a-zA-Z]{2,24}$/.test(tld)) return false;
  return true;
}

export function isValidTurkishPhoneFormat(phone: string): boolean {
  const trimmed = phone.trim();
  if (!TR_PHONE_FORMAT.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, ""); // 905XXXXXXXXX (12 digits)
  const mobile = digits.slice(2); // 5XXXXXXXXX (10 digits)
  if (!TR_GSM_PREFIX.test(mobile)) return false;
  if (/^(\d)\1{6}$/.test(mobile.slice(3))) return false;
  return true;
}

export function isValidPasswordFormat(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH &&
    /[A-ZÇĞİÖŞÜ]/.test(password) &&
    /[a-zçğıöşü]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-zÇĞİÖŞÜçğıöşü0-9\s]/.test(password)
  );
}

export function validateName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AppError(400, "Name is required", "INVALID_NAME");
  }
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > MAX_NAME_LENGTH) {
    throw new AppError(400, `Name must be between 2 and ${MAX_NAME_LENGTH} characters`, "INVALID_NAME");
  }
  return trimmed;
}

export function validateEmail(raw: unknown): string {
  if (typeof raw !== "string" || !isValidEmailFormat(raw)) {
    throw new AppError(400, "Please enter a valid email address", "INVALID_EMAIL");
  }
  return raw.trim().toLowerCase();
}

export function validateTurkishPhone(raw: unknown): string {
  if (typeof raw !== "string" || !isValidTurkishPhoneFormat(raw)) {
    throw new AppError(
      400,
      "Please enter a valid Turkish mobile number in +90 (5xx) xxx xx xx format",
      "INVALID_PHONE"
    );
  }
  return raw.trim();
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== "string" || !isValidPasswordFormat(raw)) {
    throw new AppError(
      400,
      `Password must be ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters and include at least 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special character`,
      "INVALID_PASSWORD"
    );
  }
  return raw;
}

export function parseFiniteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : undefined;
}

/** Parses room numbers from formats like "2+1", "3", "4+1" (takes number before '+'). */
export function parseRoomNum(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const str = String(value).trim();
  if (!str) return undefined;
  const raw = str.includes("+") ? str.split("+")[0].trim() : str;
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function assertStringField(value: unknown, field: string, opts: { required?: boolean; min?: number; max: number }): string {
  if (value === undefined || value === null) {
    if (opts.required) throw new AppError(400, `${field} is required`);
    return "";
  }
  if (typeof value !== "string") {
    throw new AppError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (opts.required && trimmed.length === 0) {
    throw new AppError(400, `${field} is required`);
  }
  if (opts.min !== undefined && trimmed.length > 0 && trimmed.length < opts.min) {
    throw new AppError(400, `${field} must be at least ${opts.min} characters`);
  }
  if (opts.required && opts.min !== undefined && trimmed.length < opts.min) {
    throw new AppError(400, `${field} must be at least ${opts.min} characters`);
  }
  if (trimmed.length > opts.max) {
    throw new AppError(400, `${field} cannot exceed ${opts.max} characters`);
  }
  return trimmed;
}

function assertCoordinates(lat: number, lng: number) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new AppError(400, "Latitude must be between -90 and 90");
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new AppError(400, "Longitude must be between -180 and 180");
  }
}

export interface ValidatedListingCreate {
  title: string;
  description: string;
  type: "HOME" | "OFFICE";
  price: number;
  area: number;
  rooms: number;
  city: string;
  district: string;
  neighborhood: string;
  address: string;
  lat: number;
  lng: number;
}

export function validateListingCreateInput(body: Record<string, unknown>): ValidatedListingCreate {
  const title = assertStringField(body.title, "Title", { required: true, min: MIN_TITLE_LENGTH, max: MAX_TITLE_LENGTH });
  const description = assertStringField(body.description, "Description", { max: MAX_DESCRIPTION_LENGTH });
  const city = assertStringField(body.city, "City", { required: true, min: 2, max: MAX_LOCATION_LENGTH });
  const district = assertStringField(body.district, "District", { max: MAX_LOCATION_LENGTH });
  const neighborhood = assertStringField(body.neighborhood, "Neighborhood", { max: MAX_LOCATION_LENGTH });
  const address = assertStringField(body.address, "Address", { max: MAX_ADDRESS_LENGTH });

  const rawType = body.type === undefined || body.type === "" ? "HOME" : String(body.type).trim();
  if (rawType !== "HOME" && rawType !== "OFFICE") {
    throw new AppError(400, "Listing type must be HOME or OFFICE");
  }

  const price = parseFiniteNumber(body.price);
  if (price === undefined || price <= 0 || price > MAX_PRICE) {
    throw new AppError(400, "Price must be a positive number");
  }

  const area = parseFiniteNumber(body.area);
  if (area === undefined || area <= 0 || area > MAX_AREA) {
    throw new AppError(400, "Area must be a positive number");
  }

  const rooms = parseRoomNum(body.rooms);
  if (rooms === undefined || rooms < 0 || rooms > MAX_ROOMS) {
    throw new AppError(400, `Rooms must be between 0 and ${MAX_ROOMS}`);
  }

  const lat = parseFiniteNumber(body.lat);
  const lng = parseFiniteNumber(body.lng);
  if (lat === undefined || lng === undefined) {
    throw new AppError(400, "Valid map coordinates (lat, lng) are required");
  }
  assertCoordinates(lat, lng);

  return {
    title,
    description,
    type: rawType,
    price,
    area: Math.round(area),
    rooms: Math.round(rooms),
    city,
    district,
    neighborhood,
    address,
    lat,
    lng,
  };
}

export function validateListingUpdateInput(
  body: Record<string, unknown>,
  existing: {
    title: string;
    description: string;
    type: string;
    price: number;
    area: number;
    rooms: number;
    city: string;
    district: string | null;
    neighborhood: string | null;
    address: string;
    lat: number;
    lng: number;
  }
): ValidatedListingCreate {
  const title =
    body.title !== undefined
      ? assertStringField(body.title, "Title", { required: true, min: MIN_TITLE_LENGTH, max: MAX_TITLE_LENGTH })
      : existing.title;

  const description =
    body.description !== undefined
      ? assertStringField(body.description, "Description", { max: MAX_DESCRIPTION_LENGTH })
      : existing.description;

  const city =
    body.city !== undefined
      ? assertStringField(body.city, "City", { required: true, min: 2, max: MAX_LOCATION_LENGTH })
      : existing.city;

  const district =
    body.district !== undefined
      ? assertStringField(body.district, "District", { max: MAX_LOCATION_LENGTH })
      : existing.district ?? "";

  const neighborhood =
    body.neighborhood !== undefined
      ? assertStringField(body.neighborhood, "Neighborhood", { max: MAX_LOCATION_LENGTH })
      : existing.neighborhood ?? "";

  const address =
    body.address !== undefined
      ? assertStringField(body.address, "Address", { max: MAX_ADDRESS_LENGTH })
      : existing.address;

  let type: "HOME" | "OFFICE" = existing.type === "OFFICE" ? "OFFICE" : "HOME";
  if (body.type !== undefined && body.type !== "") {
    const rawType = String(body.type).trim();
    if (rawType !== "HOME" && rawType !== "OFFICE") {
      throw new AppError(400, "Listing type must be HOME or OFFICE");
    }
    type = rawType;
  }

  let price = existing.price;
  if (body.price !== undefined && body.price !== "") {
    const parsed = parseFiniteNumber(body.price);
    if (parsed === undefined || parsed <= 0 || parsed > MAX_PRICE) {
      throw new AppError(400, "Price must be a positive number");
    }
    price = parsed;
  }

  let area = existing.area;
  if (body.area !== undefined && body.area !== "") {
    const parsed = parseFiniteNumber(body.area);
    if (parsed === undefined || parsed <= 0 || parsed > MAX_AREA) {
      throw new AppError(400, "Area must be a positive number");
    }
    area = Math.round(parsed);
  }

  let rooms = existing.rooms;
  if (body.rooms !== undefined && body.rooms !== "") {
    const parsed = parseRoomNum(body.rooms);
    if (parsed === undefined || parsed < 0 || parsed > MAX_ROOMS) {
      throw new AppError(400, `Rooms must be between 0 and ${MAX_ROOMS}`);
    }
    rooms = Math.round(parsed);
  }

  let lat = existing.lat;
  let lng = existing.lng;
  if (body.lat !== undefined && body.lat !== "") {
    const parsed = parseFiniteNumber(body.lat);
    if (parsed === undefined) throw new AppError(400, "Invalid latitude");
    lat = parsed;
  }
  if (body.lng !== undefined && body.lng !== "") {
    const parsed = parseFiniteNumber(body.lng);
    if (parsed === undefined) throw new AppError(400, "Invalid longitude");
    lng = parsed;
  }
  assertCoordinates(lat, lng);

  return {
    title,
    description,
    type,
    price,
    area,
    rooms,
    city,
    district,
    neighborhood,
    address,
    lat,
    lng,
  };
}

export function validateListingSearchRanges(q: Record<string, unknown>) {
  const minPrice = parseFiniteNumber(q.minPrice);
  const maxPrice = parseFiniteNumber(q.maxPrice);
  const minArea = parseFiniteNumber(q.minArea);
  const maxArea = parseFiniteNumber(q.maxArea);

  if (minPrice !== undefined && minPrice < 0) throw new AppError(400, "minPrice cannot be negative");
  if (maxPrice !== undefined && maxPrice < 0) throw new AppError(400, "maxPrice cannot be negative");
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new AppError(400, "minPrice cannot be greater than maxPrice");
  }

  if (minArea !== undefined && minArea < 0) throw new AppError(400, "minArea cannot be negative");
  if (maxArea !== undefined && maxArea < 0) throw new AppError(400, "maxArea cannot be negative");
  if (minArea !== undefined && maxArea !== undefined && minArea > maxArea) {
    throw new AppError(400, "minArea cannot be greater than maxArea");
  }

  const rawPage = parseFiniteNumber(q.page);
  const rawLimit = parseFiniteNumber(q.limit);
  const page = Math.max(1, Math.floor(rawPage ?? 1));
  const limit = Math.max(1, Math.min(50, Math.floor(rawLimit ?? 20)));

  return { minPrice, maxPrice, minArea, maxArea, page, limit };
}

export function validateMessageInput(body: Record<string, unknown>): {
  receiverId: number;
  content: string;
  listingId: number | null;
} {
  const receiverId = parsePositiveInt(body.receiverId);
  if (!receiverId) throw new AppError(400, "Valid receiverId is required");

  const content = assertStringField(body.content, "Message content", {
    required: true,
    min: 1,
    max: MAX_MESSAGE_LENGTH,
  });

  let listingId: number | null = null;
  if (body.listingId !== undefined && body.listingId !== null && body.listingId !== "") {
    const parsed = parseNonNegativeInt(body.listingId);
    if (parsed === null) throw new AppError(400, "Invalid listingId");
    listingId = parsed === 0 ? null : parsed;
  }

  return { receiverId, content, listingId };
}

export function validateGeoNeighborhoodsQuery(query: Record<string, unknown>): {
  namesList: string[];
  district?: string;
  districtsList: string[];
  city: string;
} {
  const rawNames = query.names ?? query.name;
  if (!rawNames) {
    return { namesList: [], districtsList: [], city: "Adana" };
  }

  const city = typeof query.city === "string" && query.city.trim() ? query.city.trim() : "Adana";
  if (city.length > MAX_LOCATION_LENGTH) {
    throw new AppError(400, "City name is too long");
  }

  const rawDistricts = query.districts ?? query.district;
  const districtsList = rawDistricts
    ? (Array.isArray(rawDistricts) ? rawDistricts : String(rawDistricts).split(","))
        .map((s) => String(s).trim())
        .filter(Boolean)
    : [];

  if (districtsList.length > 20) {
    throw new AppError(400, "Too many districts specified");
  }
  for (const d of districtsList) {
    if (d.length > MAX_LOCATION_LENGTH) {
      throw new AppError(400, "District name is too long");
    }
  }
  const district = districtsList.length === 1 ? districtsList[0] : undefined;

  const namesList = (Array.isArray(rawNames) ? rawNames : String(rawNames).split(","))
    .map((s) => String(s).trim())
    .filter(Boolean);

  if (namesList.length > MAX_GEO_NAMES) {
    throw new AppError(400, `Cannot query more than ${MAX_GEO_NAMES} neighborhoods at once`);
  }

  for (const name of namesList) {
    if (name.length > MAX_LOCATION_LENGTH) {
      throw new AppError(400, "Neighborhood name is too long");
    }
  }

  return { namesList, district, districtsList, city };
}
