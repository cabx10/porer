import crypto from "crypto";
import { Request } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./middleware/errorHandler";
import { OTP_CONFIG } from "./otpConfig";

export type OtpChannel = "EMAIL" | "SMS";

const HMAC_SECRET = process.env.JWT_SECRET || "dev-secret";

/** Converts "+90 (532) 123 45 67" -> "+905321234567". */
export function toTurkishPhoneE164(formattedPhone: string): string {
  const digits = formattedPhone.replace(/\D/g, "");
  if (digits.startsWith("90") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("0") && digits.length === 11) return `+9${digits}`;
  if (digits.startsWith("5") && digits.length === 10) return `+90${digits}`;
  return `+${digits}`;
}

/** Returns all historical/canonical string representations for duplicate checks. */
export function phoneLookupVariants(formattedPhone: string): string[] {
  const e164 = toTurkishPhoneE164(formattedPhone); // +905321234567
  const digits12 = e164.slice(1); // 905321234567
  const digits10 = digits12.slice(2); // 5321234567
  const digits11 = `0${digits10}`; // 05321234567
  const canonical = `+90 (${digits10.slice(0, 3)}) ${digits10.slice(3, 6)} ${digits10.slice(6, 8)} ${digits10.slice(8, 10)}`;
  return Array.from(new Set([formattedPhone.trim(), canonical, e164, digits12, digits11, digits10]));
}

export async function findUserByPhone(
  client: Prisma.TransactionClient | typeof prisma,
  formattedPhone: string,
  excludeUserId?: number
) {
  const e164 = toTurkishPhoneE164(formattedPhone);
  const variants = phoneLookupVariants(formattedPhone);
  return client.user.findFirst({
    where: {
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      OR: [{ phoneNormalized: e164 }, { phone: { in: variants } }],
    },
    select: { id: true },
  });
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpCode(pendingId: string, channel: OtpChannel, code: string): string {
  return crypto
    .createHmac("sha256", HMAC_SECRET)
    .update(`${pendingId}:${channel}:${code}`)
    .digest("hex");
}

export function verifyOtpHash(pendingId: string, channel: OtpChannel, code: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashOtpCode(pendingId, channel, code), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function maskPhone(formattedPhone: string): string {
  // "+90 (532) 123 45 67" -> "+90 (532) *** ** 67"
  return formattedPhone.replace(/^(\+90 \(\d{3}\)) \d{3} \d{2} (\d{2})$/, "$1 *** ** $2");
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket.remoteAddress || "unknown";
}

/**
 * Checks rate limit across IP, email, and/or phone keys against `OTP_CONFIG.rateLimitMax`.
 * Cleans up expired events opportunistically.
 */
export async function assertWithinRateLimit(keys: string[]): Promise<void> {
  const windowMs = OTP_CONFIG.rateLimitWindowMinutes * 60 * 1000;
  const cutoff = new Date(Date.now() - windowMs);

  // Opportunistic cleanup of expired events
  await prisma.otpRateLimitEvent.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });

  for (const key of keys) {
    const events = await prisma.otpRateLimitEvent.findMany({
      where: { key, createdAt: { gte: cutoff } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });

    if (events.length >= OTP_CONFIG.rateLimitMax) {
      const oldest = events[0].createdAt.getTime();
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - Date.now()) / 1000));
      throw new AppError(
        429,
        `Too many verification code requests. Please try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
        "RATE_LIMIT_EXCEEDED",
        { retryAfterSeconds }
      );
    }
  }
}

export async function recordRateLimitEvents(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await prisma.otpRateLimitEvent.createMany({
    data: keys.map((key) => ({ key })),
  });
}

/** Enforces per-(target, channel) resend cooldown (default 60 seconds). */
export async function assertCooldownElapsed(target: string, channel: OtpChannel): Promise<void> {
  const cooldownMs = OTP_CONFIG.resendCooldownSeconds * 1000;
  const latest = await prisma.verificationCode.findFirst({
    where: { target, channel },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (!latest) return;

  const elapsedMs = Date.now() - latest.createdAt.getTime();
  if (elapsedMs < cooldownMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
    throw new AppError(
      429,
      `Please wait ${retryAfterSeconds} seconds before requesting another ${channel.toLowerCase()} code.`,
      "RESEND_COOLDOWN",
      { retryAfterSeconds, channel }
    );
  }
}

export async function cleanupExpiredPendingRegistrations(): Promise<void> {
  await prisma.pendingRegistration.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
}
