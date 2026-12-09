/**
 * Central OTP & Rate-Limit configuration.
 *
 * Test sonrası rate limiti düşürmek için `rateLimitMax` değerini
 * 20'den 3–5 gibi bir değere indirebilirsiniz.
 */
export const OTP_CONFIG = {
  /** Number of digits in verification codes. */
  codeLength: 6,

  /** Verification code validity in seconds (5 minutes). */
  codeTtlSeconds: 300,

  /** Pending registration validity in seconds (15 minutes). */
  pendingTtlSeconds: 900,

  /** Maximum failed verification attempts per issued code. */
  maxAttempts: 5,

  /** Wait time in seconds before requesting a new code for the same channel/target. */
  resendCooldownSeconds: 60,

  /**
   * Max OTP send requests per IP, per email, and per phone within `rateLimitWindowMinutes`.
   * Test için 20 olarak ayarlıdır; canlı ortamda 3–5 önerilir.
   */
  rateLimitMax: 20,

  /** Rate-limit sliding window duration in minutes. */
  rateLimitWindowMinutes: 60,
} as const;
