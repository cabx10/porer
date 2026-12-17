import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { getUser, requireAuth, tryGetOptionalAuth } from "./auth";
import { emitAdminEvent, getActiveBanForUser, notActivelyBannedWhere, notifyAdminsByEmail } from "./sanctions";
import { AppError, asyncHandler, parsePositiveInt } from "./middleware/errorHandler";
import {
  validateListingCreateInput,
  validateListingSearchRanges,
  validateListingUpdateInput,
} from "./validation";
import multer from "multer";
import path from "path";
import fs from "fs";

const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};
const MAX_PHOTO_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_PHOTO_COUNT = 50;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = ALLOWED_IMAGE_MIMES[file.mimetype] || ".jpg";
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + ext);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_PHOTO_SIZE_BYTES,
    files: MAX_PHOTO_COUNT,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES[file.mimetype]) {
      return cb(new AppError(400, "Only JPG, PNG, and WEBP image files are allowed", "INVALID_FILE_TYPE"));
    }
    cb(null, true);
  },
});

function cleanupUploadedFiles(files?: Express.Multer.File[]) {
  if (!files || files.length === 0) return;
  for (const f of files) {
    if (f.path && fs.existsSync(f.path)) {
      try {
        fs.unlinkSync(f.path);
      } catch (err) {
        console.error("Error cleaning up uploaded file:", err);
      }
    }
  }
}

export const listingsRouter = Router();

listingsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const q = req.query;
    // Public catalog only shows admin-approved listings from owners who are not currently banned.
    const where: Prisma.ListingWhereInput = {
      status: "APPROVED",
      owner: notActivelyBannedWhere(),
    };
    const { minPrice, maxPrice, minArea, maxArea, page, limit } = validateListingSearchRanges(
      q as Record<string, unknown>
    );

    if (minPrice !== undefined || maxPrice !== undefined) where.price = { gte: minPrice, lte: maxPrice };
    if (minArea !== undefined || maxArea !== undefined) where.area = { gte: minArea, lte: maxArea };

    // Multi-district support (comma-separated, array, or single string)
    const rawDistricts = q.districts ?? q.district;
    if (rawDistricts) {
      const districtList = (Array.isArray(rawDistricts) ? rawDistricts : String(rawDistricts).split(","))
        .map((d) => String(d).trim())
        .filter(Boolean);
      if (districtList.length === 1) {
        where.district = districtList[0];
      } else if (districtList.length > 1) {
        where.district = { in: districtList };
      }
    }

    if (q.city) where.city = String(q.city).trim();

    // Multi-neighborhood support (comma-separated, array, or single string)
    const rawNeighborhoods = q.neighborhoods ?? q.neighborhood;
    if (rawNeighborhoods) {
      const neighborhoodList = (Array.isArray(rawNeighborhoods) ? rawNeighborhoods : String(rawNeighborhoods).split(","))
        .map((n) => String(n).trim())
        .filter(Boolean);
      if (neighborhoodList.length === 1) {
        where.neighborhood = neighborhoodList[0];
      } else if (neighborhoodList.length > 1) {
        where.neighborhood = { in: neighborhoodList };
      }
    }

    if (q.type === "HOME" || q.type === "OFFICE") where.type = q.type;

    const roomConditions: Prisma.ListingWhereInput[] = [];

    const rawRooms = q.rooms;
    if (rawRooms !== undefined && rawRooms !== "") {
      const parts = (Array.isArray(rawRooms) ? rawRooms : String(rawRooms).split(/[,;\s]+/))
        .map((r) => String(r).trim())
        .filter(Boolean);

      const exactRooms: number[] = [];
      let includeFivePlus = false;

      for (const part of parts) {
        if (part === "5+" || part === "5_plus" || part === "5plus") {
          includeFivePlus = true;
        } else if (part.includes("+")) {
          const beforePlus = part.split("+")[0].trim();
          const n = Number(beforePlus);
          if (Number.isInteger(n) && n >= 0) exactRooms.push(n);
        } else {
          const n = Number(part);
          if (Number.isInteger(n) && n >= 0) exactRooms.push(n);
        }
      }

      const presetConditions: Prisma.ListingWhereInput[] = [];
      if (exactRooms.length > 0) {
        presetConditions.push({ rooms: { in: exactRooms } });
      }
      if (includeFivePlus) {
        presetConditions.push({ rooms: { gte: 5 } });
      }

      if (presetConditions.length === 1) {
        roomConditions.push(presetConditions[0]);
      } else if (presetConditions.length > 1) {
        roomConditions.push({ OR: presetConditions });
      }
    }

    const rawMinRooms = q.minRooms;
    if (rawMinRooms !== undefined && rawMinRooms !== "") {
      const str = String(rawMinRooms).trim();
      const n = str.includes("+") ? Number(str.split("+")[0].trim()) : Number(str);
      if (Number.isFinite(n) && n >= 0) {
        roomConditions.push({ rooms: { gte: Math.floor(n) } });
      }
    }

    if (roomConditions.length === 1) {
      Object.assign(where, roomConditions[0]);
    } else if (roomConditions.length > 1) {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
        ...roomConditions,
      ];
    }

    // Sorting options: newest (default), oldest, price_asc, price_desc, area_asc, area_desc
    let orderBy: Prisma.ListingOrderByWithRelationInput = { createdAt: "desc" };
    const sort = String(q.sort ?? "").toLowerCase();
    if (sort === "price_asc" || sort === "price_low") {
      orderBy = { price: "asc" };
    } else if (sort === "price_desc" || sort === "price_high") {
      orderBy = { price: "desc" };
    } else if (sort === "area_asc" || sort === "area_low") {
      orderBy = { area: "asc" };
    } else if (sort === "area_desc" || sort === "area_high") {
      orderBy = { area: "desc" };
    } else if (sort === "oldest" || sort === "date_asc") {
      orderBy = { createdAt: "asc" };
    }

    const [items, total] = await Promise.all([
      prisma.listing.findMany({ where, orderBy, skip: (page - 1) * limit, take: limit }),
      prisma.listing.count({ where }),
    ]);
    res.json({ items, total, page, pages: Math.ceil(total / limit) });
  })
);

listingsRouter.get(
  "/mine",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const items = await prisma.listing.findMany({
      where: { ownerId: getUser(req).id },
      orderBy: { createdAt: "desc" },
    });
    res.json(items);
  })
);

listingsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.params.id);
    if (!listingId) throw new AppError(400, "Invalid listing ID");

    const item = await prisma.listing.findUnique({
      where: { id: listingId },
      include: {
        owner: {
          select: {
            id: true,
            name: true,
            phone: true,
            isPermanentlyBanned: true,
            bannedUntil: true,
            banReason: true,
          },
        },
      },
    });
    if (!item) throw new AppError(404, "Listing not found");

    const ownerBanned = Boolean(getActiveBanForUser(item.owner));
    const isPubliclyVisible = item.status === "APPROVED" && !ownerBanned;

    if (!isPubliclyVisible) {
      const viewer = await tryGetOptionalAuth(req);
      const canPreview = Boolean(viewer && (viewer.isAdmin || viewer.id === item.ownerId));
      if (!canPreview) {
        throw new AppError(404, "Listing not found");
      }
    }

    const { isPermanentlyBanned: _ipb, bannedUntil: _bu, banReason: _br, ...safeOwner } = item.owner;
    res.json({ ...item, owner: safeOwner });
  })
);

listingsRouter.post(
  "/",
  requireAuth(),
  upload.array("photos", MAX_PHOTO_COUNT),
  asyncHandler(async (req, res) => {
    const files = req.files as Express.Multer.File[] | undefined;
    try {
      const data = validateListingCreateInput((req.body ?? {}) as Record<string, unknown>);
      const photoUrls = files ? files.map((f) => "/uploads/" + f.filename) : [];

      const userId = getUser(req).id;
      const created = await prisma.listing.create({
        data: {
          ...data,
          photos: photoUrls,
          ownerId: userId,
          status: "PENDING",
        },
        include: { owner: { select: { name: true } } },
      });

      const { owner, ...listingPayload } = created;
      notifyAdminsByEmail({
        kind: "LISTING_PENDING",
        actorName: owner.name,
        subjectLine: `Yeni İlan Onay Bekliyor (#${created.id})`,
        summary: `#${created.id} "${created.title}" ilanı yayınlanmak için onayınızı bekliyor.`,
        detail: `${created.district ? `${created.district}, ` : ""}${created.city} · ${created.price} ₺/ay · ${created.area} m²`,
        adminPath: "/admin/listings?status=PENDING",
        excludeUserId: userId,
      });
      emitAdminEvent(req.app.get("io"), {
        type: "listing_pending",
        scope: "listings",
        entityId: created.id,
        actorName: owner.name,
        title: created.title,
        notify: true,
      });

      res.status(201).json(listingPayload);
    } catch (err) {
      cleanupUploadedFiles(files);
      throw err;
    }
  })
);

listingsRouter.delete(
  "/:id",
  requireAuth(),
  asyncHandler(async (req, res) => {
    const listingId = parsePositiveInt(req.params.id);
    if (!listingId) throw new AppError(400, "Invalid listing ID");

    const userId = getUser(req).id;
    const listing = await prisma.listing.findUnique({ where: { id: listingId } });
    if (!listing || listing.ownerId !== userId) {
      throw new AppError(404, "Not found or not authorized");
    }

    await prisma.listing.delete({ where: { id: listingId } });
    emitAdminEvent(req.app.get("io"), {
      type: "listing_updated",
      scope: "listings",
      entityId: listingId,
    });

    // Delete photos after a delay to avoid breaking immediate reloads
    if (listing.photos && listing.photos.length > 0) {
      setTimeout(() => {
        listing.photos.forEach((photo) => {
          const filePath = path.join(process.cwd(), photo.replace(/^\//, ""));
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
            } catch (e) {
              console.error("Error deleting photo:", e);
            }
          }
        });
      }, 15 * 60 * 1000);
    }

    res.json({ ok: true });
  })
);

listingsRouter.put(
  "/:id",
  requireAuth(),
  upload.array("photos", MAX_PHOTO_COUNT),
  asyncHandler(async (req, res) => {
    const files = req.files as Express.Multer.File[] | undefined;
    try {
      const listingId = parsePositiveInt(req.params.id);
      if (!listingId) throw new AppError(400, "Invalid listing ID");

      const userId = getUser(req).id;
      const listing = await prisma.listing.findUnique({ where: { id: listingId } });
      if (!listing || listing.ownerId !== userId) {
        throw new AppError(404, "Not found or not authorized");
      }

      const data = validateListingUpdateInput((req.body ?? {}) as Record<string, unknown>, listing);

      let photoUrls = listing.photos || [];
      if (files && files.length > 0) {
        if (photoUrls.length + files.length > MAX_PHOTO_COUNT) {
          throw new AppError(400, `A listing can have at most ${MAX_PHOTO_COUNT} photos`);
        }
        const newPhotos = files.map((f) => "/uploads/" + f.filename);
        photoUrls = [...photoUrls, ...newPhotos];
      }

      // Editing a listing sends it back to admin approval queue to prevent post-approval abuse.
      const updated = await prisma.listing.update({
        where: { id: listingId },
        data: {
          ...data,
          photos: photoUrls,
          status: "PENDING",
          rejectionReason: null,
          reviewedAt: null,
          reviewedById: null,
        },
        include: { owner: { select: { name: true } } },
      });

      const { owner, ...updatedPayload } = updated;
      notifyAdminsByEmail({
        kind: "LISTING_EDITED_PENDING",
        actorName: owner.name,
        subjectLine: `Düzenlenen İlan Onay Bekliyor (#${updated.id})`,
        summary: `#${updated.id} "${updated.title}" ilanı düzenlendi ve tekrar onay kuyruğuna alındı.`,
        detail: `${updated.district ? `${updated.district}, ` : ""}${updated.city} · ${updated.price} ₺/ay · ${updated.area} m²`,
        adminPath: "/admin/listings?status=PENDING",
        excludeUserId: userId,
      });
      emitAdminEvent(req.app.get("io"), {
        type: "listing_edited",
        scope: "listings",
        entityId: updated.id,
        actorName: owner.name,
        title: updated.title,
        notify: true,
      });

      res.json(updatedPayload);
    } catch (err) {
      cleanupUploadedFiles(files);
      throw err;
    }
  })
);
