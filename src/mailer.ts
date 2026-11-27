import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailMessage, Mailer } from './types.js';

export interface GmailSmtpMailerOptions {
  user: string;
  appPassword: string;
}

export class GmailSmtpMailer implements Mailer {
  private readonly from: string;
  private readonly transporter: Transporter;

  constructor(options: GmailSmtpMailerOptions) {
    this.from = options.user;
    this.transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: options.user,
        pass: options.appPassword,
      },
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
  }
}

export function buildErrorAlertText(stepName: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return [
    'AI Job Hunter - Daily Discovery failed.',
    '',
    `Step: ${stepName}`,
    `Error: ${message}`,
  ].join('\n');
}
