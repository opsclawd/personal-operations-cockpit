import { createHmac } from 'node:crypto';
import type { IAlertChannelPort } from '@cockpit/application';
import {
  SecurityAlertDtoSchema,
  SyncFailureAlertDtoSchema,
  type SecurityAlertDto,
  type SyncFailureAlertDto
} from '@cockpit/contracts';

export const DEFAULT_ALERT_WEBHOOK_TIMEOUT_MS = 10_000;

export class WebhookAlertConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookAlertConfigError';
  }
}

export class WebhookAlertDeliveryError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'WebhookAlertDeliveryError';
    this.statusCode = statusCode;
  }
}

export interface WebhookAlertConfig {
  readonly webhookUrl?: string;
  readonly webhookSecret?: string;
  readonly timeoutMs: number;
}

export function parseWebhookAlertConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): WebhookAlertConfig {
  const rawUrl = env.COCKPIT_ALERT_WEBHOOK_URL?.trim();
  let webhookUrl: string | undefined;
  if (rawUrl && rawUrl.length > 0) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new WebhookAlertConfigError(
        `Invalid COCKPIT_ALERT_WEBHOOK_URL "${rawUrl}": must be a valid http(s) URL.`
      );
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new WebhookAlertConfigError(
        `Invalid COCKPIT_ALERT_WEBHOOK_URL protocol "${parsed.protocol}": expected http: or https:.`
      );
    }
    webhookUrl = parsed.toString();
  }

  const rawTimeout = env.COCKPIT_ALERT_WEBHOOK_TIMEOUT_MS?.trim();
  let timeoutMs = DEFAULT_ALERT_WEBHOOK_TIMEOUT_MS;
  if (rawTimeout && rawTimeout.length > 0) {
    if (!/^\d+$/.test(rawTimeout)) {
      throw new WebhookAlertConfigError(
        `Invalid COCKPIT_ALERT_WEBHOOK_TIMEOUT_MS "${rawTimeout}": must be a positive integer.`
      );
    }
    timeoutMs = Number(rawTimeout);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new WebhookAlertConfigError(
        `Invalid COCKPIT_ALERT_WEBHOOK_TIMEOUT_MS "${rawTimeout}": must be a positive integer.`
      );
    }
  }

  const rawSecret = env.COCKPIT_ALERT_WEBHOOK_SECRET?.trim();
  const webhookSecret = rawSecret && rawSecret.length > 0 ? rawSecret : undefined;

  return {
    webhookUrl,
    webhookSecret,
    timeoutMs
  };
}

export interface WebhookAlertAdapterOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly webhookUrl?: string;
  readonly webhookSecret?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export class WebhookAlertAdapter implements IAlertChannelPort {
  private readonly webhookUrl?: string;
  private readonly webhookSecret?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WebhookAlertAdapterOptions = {}) {
    const config = parseWebhookAlertConfig({
      ...(options.env ?? {}),
      ...(options.webhookUrl !== undefined
        ? { COCKPIT_ALERT_WEBHOOK_URL: options.webhookUrl }
        : {}),
      ...(options.webhookSecret !== undefined
        ? { COCKPIT_ALERT_WEBHOOK_SECRET: options.webhookSecret }
        : {}),
      ...(options.timeoutMs !== undefined
        ? { COCKPIT_ALERT_WEBHOOK_TIMEOUT_MS: String(options.timeoutMs) }
        : {})
    });

    this.webhookUrl = config.webhookUrl;
    this.webhookSecret = config.webhookSecret;
    this.timeoutMs = config.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get isEnabled(): boolean {
    return this.webhookUrl !== undefined;
  }

  private async postPayload(payload: unknown): Promise<void> {
    if (!this.webhookUrl) {
      return;
    }

    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };

    if (this.webhookSecret) {
      const signature = createHmac('sha256', this.webhookSecret)
        .update(body, 'utf8')
        .digest('hex');
      headers['X-Cockpit-Signature-256'] = `sha256=${signature}`;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.webhookUrl, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(this.timeoutMs)
      });
    } catch (error) {
      throw new WebhookAlertDeliveryError(
        `Webhook alert delivery failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }

    if (!response.ok) {
      throw new WebhookAlertDeliveryError(
        `Webhook alert endpoint responded with HTTP ${response.status}.`,
        response.status
      );
    }
  }

  async notifySyncFailure(alert: SyncFailureAlertDto): Promise<void> {
    const validated = SyncFailureAlertDtoSchema.parse(alert);
    await this.postPayload({
      event: 'sync_failure',
      ...validated
    });
  }

  async notifySecurityFindings(alert: SecurityAlertDto): Promise<void> {
    const validated = SecurityAlertDtoSchema.parse(alert);
    await this.postPayload({
      event: 'security_findings',
      ...validated
    });
  }
}
