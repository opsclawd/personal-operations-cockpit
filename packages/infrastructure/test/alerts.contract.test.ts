import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import type { SyncFailureAlertDto } from '@cockpit/contracts';
import {
  CompositeAlertChannelAdapter,
  DashboardBannerAlertAdapter,
  InMemoryDashboardAlertStore,
  WebhookAlertAdapter,
  WebhookAlertConfigError
} from '../src/index.js';

function makeFailureAlert(): SyncFailureAlertDto {
  return {
    runId: 'run-auth-001',
    occurredAt: '2026-01-08T06:30:05Z',
    errorCode: 'NLM_AUTH_FAILED',
    message: 'NotebookLM session expired',
    remediationCommands: ['nlm auth refresh', 'nlm login']
  };
}

describe('Alert channel adapters contract tests', () => {
  it('persists banner alerts in DashboardBannerAlertAdapter and delivers signed webhook payload when configured', async () => {
    const received: Array<{
      readonly headers: Record<string, string | string[] | undefined>;
      readonly body: string;
    }> = [];

    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push({
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
        res.statusCode = 202;
        res.end('accepted');
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind test HTTP server');
      }

      const webhookSecret = 'test-webhook-secret';
      const store = new InMemoryDashboardAlertStore();
      const dashboard = new DashboardBannerAlertAdapter(store, () => 'alert-1');
      const webhook = new WebhookAlertAdapter({
        env: {
          COCKPIT_ALERT_WEBHOOK_URL: `http://127.0.0.1:${addr.port}/hooks/sync`,
          COCKPIT_ALERT_WEBHOOK_SECRET: webhookSecret
        }
      });
      const composite = new CompositeAlertChannelAdapter([dashboard, webhook]);

      expect(webhook.isEnabled).toBe(true);
      await composite.notifySyncFailure(makeFailureAlert());

      const stored = await dashboard.listAlerts();
      expect(stored).toEqual([
        {
          id: 'alert-1',
          alertType: 'sync_failure',
          runId: 'run-auth-001',
          occurredAt: '2026-01-08T06:30:05Z',
          errorCode: 'NLM_AUTH_FAILED',
          message: 'NotebookLM session expired',
          remediationCommands: ['nlm auth refresh', 'nlm login']
        }
      ]);

      expect(received).toHaveLength(1);
      const parsedBody = JSON.parse(received[0]!.body) as Record<string, unknown>;
      expect(parsedBody).toMatchObject({
        event: 'sync_failure',
        runId: 'run-auth-001',
        errorCode: 'NLM_AUTH_FAILED',
        remediationCommands: ['nlm auth refresh', 'nlm login']
      });

      const expectedSig = `sha256=${createHmac('sha256', webhookSecret).update(received[0]!.body, 'utf8').digest('hex')}`;
      expect(received[0]!.headers['x-cockpit-signature-256']).toBe(expectedSig);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('skips external webhook delivery cleanly when COCKPIT_ALERT_WEBHOOK_URL is absent', async () => {
    let fetchCalled = false;
    const webhook = new WebhookAlertAdapter({
      env: {},
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('ok');
      }
    });

    expect(webhook.isEnabled).toBe(false);
    await expect(webhook.notifySyncFailure(makeFailureAlert())).resolves.toBeUndefined();
    expect(fetchCalled).toBe(false);
  });

  it('rejects invalid webhook URL protocol deterministically (NEG-1)', () => {
    expect(
      () =>
        new WebhookAlertAdapter({
          env: { COCKPIT_ALERT_WEBHOOK_URL: 'ftp://example.com/hook' }
        })
    ).toThrow(WebhookAlertConfigError);
  });
});
