import jwt from "jsonwebtoken";
import { Prisma } from "@prisma/client";
import type { Server as SocketServer } from "socket.io";
import { prisma } from "./db";
import { AdminAlertKind, getEmailProvider } from "./providers/email";

export type AdminLiveEventScope = "listings" | "reports" | "tickets" | "users" | "admins" | "audit";

export type AdminLiveEventType =
  | "listing_pending"
  | "listing_edited"
  | "listing_updated"
  | "report_created"
  | "report_updated"
  | "ticket_created"
  | "ticket_reply"
  | "ticket_updated"
  | "ban_appeal"
  | "user_created"
  | "user_sanctioned"
  | "admin_changed";

export interface AdminLiveEvent {
  type: AdminLiveEventType;
  scope: AdminLiveEventScope;
  entityId?: number;
  actorName?: string;
  title?: string;
  notify?: boolean;
}

export function emitAdminEvent(io: SocketServer | undefined, event: AdminLiveEvent) {
  if (!io) return;
  io.to("admins").emit("admin:event", event);
}

const SECRET = process.env.JWT_SECRET || "dev-secret";

export const ALLOWED_BAN_DURATIONS = [1, 3, 5, 7, 30, 90] as const;
export type AllowedBanDuration = (typeof ALLOWED_BAN_DURATIONS)[number];

export interface ActiveBanInfo {
  sanctionId: number | null;
  isPermanent: boolean;
  bannedUntil: string | null;
  reason: string;
  remainingMs: number | null;
}

export interface BannableUserFields {
  id: number;
  name?: string;
  email?: string;
  isPermanentlyBanned: boolean;
  bannedUntil: Date | null;
  banReason: string | null;
  activeBanId?: number | null;
}

export function getActiveBanForUser(user: BannableUserFields | null | undefined): ActiveBanInfo | null {
  if (!user) return null;

  if (user.isPermanentlyBanned) {
    return {
      sanctionId: user.activeBanId ?? null,
      isPermanent: true,
      bannedUntil: null,
      reason: user.banReason || "Hesabınız platform kurallarını ihlal ettiği için kalıcı olarak yasaklanmıştır.",
      remainingMs: null,
    };
  }

  if (user.bannedUntil) {
    const remainingMs = user.bannedUntil.getTime() - Date.now();
    if (remainingMs > 0) {
      return {
        sanctionId: user.activeBanId ?? null,
        isPermanent: false,
        bannedUntil: user.bannedUntil.toISOString(),
        reason: user.banReason || "Hesabınız geçici olarak askıya alınmıştır.",
        remainingMs,
      };
    }
  }

  return null;
}

/** Prisma where clause matching users who are NOT currently actively banned. */
export function notActivelyBannedWhere(now = new Date()): Prisma.UserWhereInput {
  return {
    isPermanentlyBanned: false,
    OR: [{ bannedUntil: null }, { bannedUntil: { lte: now } }],
  };
}

/** Prisma where clause matching users who ARE currently actively banned. */
export function activelyBannedWhere(now = new Date()): Prisma.UserWhereInput {
  return {
    OR: [{ isPermanentlyBanned: true }, { bannedUntil: { gt: now } }],
  };
}

export function signBanAppealToken(userId: number): string {
  return jwt.sign({ id: userId, scope: "ban_appeal" }, SECRET, { expiresIn: "4h" });
}

export function verifyBanAppealToken(token: string): { id: number } {
  const p = jwt.verify(token, SECRET) as { id?: unknown; scope?: unknown };
  if (!p || p.scope !== "ban_appeal" || typeof p.id !== "number" || !Number.isInteger(p.id) || p.id <= 0) {
    throw new Error("Invalid ban appeal token");
  }
  return { id: p.id };
}

export function buildBannedErrorPayload(user: BannableUserFields, activeBan: ActiveBanInfo) {
  return {
    error: activeBan.isPermanent
      ? "Account is permanently banned"
      : "Account is temporarily suspended",
    code: "USER_BANNED",
    ban: {
      ...activeBan,
      userName: user.name,
      userEmail: user.email,
    },
    appealToken: signBanAppealToken(user.id),
  };
}

export async function createAuditLog(params: {
  adminId: number;
  action: string;
  targetType: string;
  targetId?: number | null;
  summary: string;
  metadata?: Prisma.InputJsonValue;
}) {
  try {
    await prisma.adminAuditLog.create({
      data: {
        adminId: params.adminId,
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId ?? null,
        summary: params.summary,
        metadata: params.metadata ?? undefined,
      },
    });
  } catch (err) {
    console.error("Failed to record audit log:", err);
  }
}

/**
 * Fire-and-forget email notification to all active (non-banned) ADMIN accounts.
 * Used for moderation queue alerts (pending listings, reports, support tickets, ban appeals).
 */
export function notifyAdminsByEmail(params: {
  kind: AdminAlertKind;
  actorName: string;
  subjectLine: string;
  summary: string;
  detail?: string;
  adminPath: string;
  excludeUserId?: number;
}) {
  void (async () => {
    const admins = await prisma.user.findMany({
      where: {
        role: "ADMIN",
        ...notActivelyBannedWhere(),
        ...(params.excludeUserId ? { id: { not: params.excludeUserId } } : {}),
      },
      select: { name: true, email: true },
    });

    const provider = getEmailProvider();
    await Promise.all(
      admins
        .filter((a) => Boolean(a.email))
        .map((a) =>
          provider.sendAdminAlertNotification({
            to: a.email,
            adminName: a.name,
            kind: params.kind,
            actorName: params.actorName,
            subjectLine: params.subjectLine,
            summary: params.summary,
            detail: params.detail,
            adminPath: params.adminPath,
          })
        )
    );
  })().catch((err) => console.error("[EMAIL] Admin alert notification failed:", err));
}
