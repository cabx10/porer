export interface EmailOtpPayload {
  to: string;
  name: string;
  code: string;
  ttlMinutes: number;
}

export interface EmailProvider {
  sendOtp(payload: EmailOtpPayload): Promise<void>;
}

class TerminalEmailProvider implements EmailProvider {
  async sendOtp(payload: EmailOtpPayload): Promise<void> {
    console.log("==================================================");
    console.log(`[OTP][EMAIL] To: ${payload.to} | Code: ${payload.code} (${payload.ttlMinutes} dk)`);
    console.log("==================================================");
  }
}

const provider: EmailProvider = new TerminalEmailProvider();

export function getEmailProvider(): EmailProvider {
  return provider;
}
