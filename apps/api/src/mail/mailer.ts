import { Inject, Injectable } from "@nestjs/common";
import { createTransport, type Transporter } from "nodemailer";
import { CONFIG, type Config } from "../common/config.js";
import { logger } from "../common/logger.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class Mailer {
  private readonly transport: Transporter | null;

  constructor(@Inject(CONFIG) private readonly config: Config) {
    this.transport = config.SMTP_URL ? createTransport(config.SMTP_URL) : null;
  }

  /** Returns whether the mail server took the message. A mail outage must not undo saved work. */
  async send(mail: Mail): Promise<boolean> {
    if (!this.transport) {
      // The text holds sign-in links, so only a developer's own log may show it.
      if (this.config.NODE_ENV === "development") logger.info({ mail }, "email not sent: SMTP_URL is empty");
      else logger.error({ subject: mail.subject }, "email not sent: SMTP_URL is empty");
      return false;
    }
    try {
      await this.transport.sendMail({ from: this.config.MAIL_FROM, ...mail });
      return true;
    } catch (error) {
      logger.error({ err: error, subject: mail.subject }, "email failed");
      return false;
    }
  }
}
