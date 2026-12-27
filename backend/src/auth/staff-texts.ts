import { Injectable, Logger } from '@nestjs/common';

/** Sends one text; true only when the gateway accepted it. `number` is E.164 without the "+". */
export type TextSender = (number: string, text: string) => Promise<boolean>;

/**
 * Texts to staff (password reset codes). The SMS module plugs in whichever gateway is switched on,
 * so the auth module does not need to know how messages go out. Without one, nothing is sent and
 * callers fall back (a reset request goes to the administrators instead).
 */
@Injectable()
export class StaffTexts {
  private readonly logger = new Logger(StaffTexts.name);
  private sender: TextSender | null = null;

  use(sender: TextSender): void {
    this.sender = sender;
  }

  get available(): boolean {
    return this.sender !== null;
  }

  /** Never logs the number or the text (the text holds a code). */
  async send(number: string, text: string): Promise<boolean> {
    if (!this.sender) return false;
    try {
      return await this.sender(number, text);
    } catch (error) {
      this.logger.error({ err: error }, 'Could not send a text to a staff member');
      return false;
    }
  }
}
