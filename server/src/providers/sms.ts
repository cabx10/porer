export interface SmsOtpPayload {
  /** E.164 format, e.g. "+905321234567" */
  toE164: string;
  /** Formatted display string, e.g. "+90 (532) 123 45 67" */
  toDisplay: string;
  code: string;
  ttlMinutes: number;
}

export interface SmsProvider {
  sendOtp(payload: SmsOtpPayload): Promise<void>;
}

class TerminalSmsProvider implements SmsProvider {
  async sendOtp(payload: SmsOtpPayload): Promise<void> {
    console.log("==================================================");
    console.log(`[OTP][SMS]   To: ${payload.toDisplay} | Code: ${payload.code} (${payload.ttlMinutes} dk)`);
    console.log("==================================================");
  }
}

const provider: SmsProvider = new TerminalSmsProvider();

export function getSmsProvider(): SmsProvider {
  return provider;
}
