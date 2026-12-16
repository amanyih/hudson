import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export type Mail = { to: string; subject: string; text: string; html: string };

/**
 * Sends email through SMTP (the same server the site uses). Without
 * SMTP_HOST (local dev, tests) the message is logged instead.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transport: Transporter | null = null;

  get enabled() {
    return Boolean(process.env.SMTP_HOST);
  }

  private getTransport() {
    this.transport ??= nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth:
        process.env.SMTP_USER && process.env.SMTP_PASSWORD
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
          : undefined,
    });
    return this.transport;
  }

  async send(mail: Mail) {
    if (!this.enabled) {
      this.logger.log(`mail not sent (no SMTP_HOST): ${mail.subject}`);
      return;
    }
    await this.getTransport().sendMail({
      from: process.env.SMTP_FROM || 'Keys <no-reply@keys.local>',
      ...mail,
    });
  }
}
