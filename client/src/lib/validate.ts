export const TR_PHONE_PREFIX = "+90 (5";

const TR_PHONE_FORMAT = /^\+90 \(5\d{2}\) \d{3} \d{2} \d{2}$/;
const TR_GSM_PREFIX = /^5(?:0[1567]|1[06]|24|3\d|4\d|5[1-59]|61)/;

/**
 * Formats user input or pasted phone numbers into "+90 (5xx) xxx xx xx".
 * Always preserves the "+90 (5" prefix.
 */
export function formatTrPhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  let rest = "";

  if (digits.startsWith("905")) {
    const afterPrefix = digits.slice(3);
    if (afterPrefix.startsWith("905") && afterPrefix.length >= 12) {
      rest = afterPrefix.slice(3, 12);
    } else if (afterPrefix.startsWith("05") && afterPrefix.length >= 11) {
      rest = afterPrefix.slice(2, 11);
    } else if (afterPrefix.startsWith("5") && afterPrefix.length >= 10) {
      rest = afterPrefix.slice(1, 10);
    } else {
      rest = afterPrefix.slice(0, 9);
    }
  } else if (digits.startsWith("90")) {
    rest = "";
  } else if (digits.startsWith("05")) {
    rest = digits.slice(2, 11);
  } else if (digits.startsWith("5")) {
    rest = digits.slice(1, 10);
  } else if (digits.length > 0 && digits !== "9") {
    rest = digits.slice(0, 9);
  }

  if (rest.length === 0) return TR_PHONE_PREFIX;
  if (rest.length <= 2) return `+90 (5${rest}`;
  if (rest.length <= 5) return `+90 (5${rest.slice(0, 2)}) ${rest.slice(2)}`;
  if (rest.length <= 7) return `+90 (5${rest.slice(0, 2)}) ${rest.slice(2, 5)} ${rest.slice(5)}`;
  return `+90 (5${rest.slice(0, 2)}) ${rest.slice(2, 5)} ${rest.slice(5, 7)} ${rest.slice(7, 9)}`;
}

export function isValidPhone(phone: string): boolean {
  const trimmed = phone.trim();
  if (!TR_PHONE_FORMAT.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  const mobile = digits.slice(2); // 5XXXXXXXXX
  if (!TR_GSM_PREFIX.test(mobile)) return false;
  if (/^(\d)\1{6}$/.test(mobile.slice(3))) return false;
  return true;
}

export function isValidEmail(email: string): boolean {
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

export interface PasswordChecks {
  length: boolean;
  upper: boolean;
  lower: boolean;
  digit: boolean;
  special: boolean;
}

export function checkPasswordRules(password: string): PasswordChecks {
  return {
    length: password.length >= 6 && password.length <= 24,
    upper: /[A-ZÇĞİÖŞÜ]/.test(password),
    lower: /[a-zçğıöşü]/.test(password),
    digit: /[0-9]/.test(password),
    special: /[^A-Za-zÇĞİÖŞÜçğıöşü0-9\s]/.test(password),
  };
}

export function isValidPassword(password: string): boolean {
  const c = checkPasswordRules(password);
  return c.length && c.upper && c.lower && c.digit && c.special;
}
