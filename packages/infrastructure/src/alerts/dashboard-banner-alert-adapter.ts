import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { IAlertChannelPort } from '@cockpit/application';
import {
  DashboardBannerAlertDtoSchema,
  SecurityAlertDtoSchema,
  SyncFailureAlertDtoSchema,
  type DashboardBannerAlertDto,
  type SecurityAlertDto,
  type SyncFailureAlertDto
} from '@cockpit/contracts';

export interface IDashboardAlertStore {
  saveAlert(alert: DashboardBannerAlertDto): Promise<void>;
  listAlerts(limit?: number): Promise<readonly DashboardBannerAlertDto[]>;
}

export class InMemoryDashboardAlertStore implements IDashboardAlertStore {
  private readonly alerts: DashboardBannerAlertDto[] = [];

  async saveAlert(alert: DashboardBannerAlertDto): Promise<void> {
    const validated = DashboardBannerAlertDtoSchema.parse(alert);
    this.alerts.push(validated);
  }

  async listAlerts(limit?: number): Promise<readonly DashboardBannerAlertDto[]> {
    const ordered = [...this.alerts].sort(
      (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)
    );
    return limit !== undefined ? ordered.slice(0, limit) : ordered;
  }
}

export class PrismaDashboardAlertStore implements IDashboardAlertStore {
  constructor(private readonly prisma: PrismaClient) {}

  async saveAlert(alert: DashboardBannerAlertDto): Promise<void> {
    const validated = DashboardBannerAlertDtoSchema.parse(alert);

    if (validated.alertType === 'sync_failure') {
      await this.prisma.dashboardAlertRecord.create({
        data: {
          id: validated.id,
          alertType: validated.alertType,
          runId: validated.runId,
          occurredAt: new Date(validated.occurredAt),
          occurredAtIso: validated.occurredAt,
          errorCode: validated.errorCode,
          message: validated.message,
          remediationCommandsJson: validated.remediationCommands as unknown as Prisma.InputJsonValue
        }
      });
      return;
    }

    await this.prisma.dashboardAlertRecord.create({
      data: {
        id: validated.id,
        alertType: validated.alertType,
        runId: validated.runId,
        occurredAt: new Date(validated.occurredAt),
        occurredAtIso: validated.occurredAt,
        findingsCount: validated.findingsCount,
        affectedNotebooksJson: validated.affectedNotebooks as unknown as Prisma.InputJsonValue
      }
    });
  }

  async listAlerts(limit = 50): Promise<readonly DashboardBannerAlertDto[]> {
    const rows = await this.prisma.dashboardAlertRecord.findMany({
      orderBy: { occurredAt: 'desc' },
      take: limit
    });

    return rows.map((row) => {
      if (row.alertType === 'sync_failure') {
        return DashboardBannerAlertDtoSchema.parse({
          id: row.id,
          alertType: 'sync_failure',
          runId: row.runId,
          occurredAt: row.occurredAtIso,
          errorCode: row.errorCode ?? 'UNKNOWN',
          message: row.message ?? '',
          remediationCommands: Array.isArray(row.remediationCommandsJson)
            ? row.remediationCommandsJson
            : []
        });
      }

      return DashboardBannerAlertDtoSchema.parse({
        id: row.id,
        alertType: 'security_findings',
        runId: row.runId,
        occurredAt: row.occurredAtIso,
        findingsCount: row.findingsCount ?? 1,
        affectedNotebooks: Array.isArray(row.affectedNotebooksJson)
          ? row.affectedNotebooksJson
          : []
      });
    });
  }
}

export class DashboardBannerAlertAdapter implements IAlertChannelPort {
  private readonly store: IDashboardAlertStore;
  private readonly idGenerator: () => string;

  constructor(
    store: IDashboardAlertStore,
    idGenerator: () => string = () => `alert-${randomUUID()}`
  ) {
    this.store = store;
    this.idGenerator = idGenerator;
  }

  async notifySyncFailure(alert: SyncFailureAlertDto): Promise<void> {
    const validated = SyncFailureAlertDtoSchema.parse(alert);
    await this.store.saveAlert({
      id: this.idGenerator(),
      alertType: 'sync_failure',
      runId: validated.runId,
      occurredAt: validated.occurredAt,
      errorCode: validated.errorCode,
      message: validated.message,
      remediationCommands: validated.remediationCommands
    });
  }

  async notifySecurityFindings(alert: SecurityAlertDto): Promise<void> {
    const validated = SecurityAlertDtoSchema.parse(alert);
    await this.store.saveAlert({
      id: this.idGenerator(),
      alertType: 'security_findings',
      runId: validated.runId,
      occurredAt: validated.occurredAt,
      findingsCount: validated.findingsCount,
      affectedNotebooks: validated.affectedNotebooks
    });
  }

  listAlerts(limit?: number): Promise<readonly DashboardBannerAlertDto[]> {
    return this.store.listAlerts(limit);
  }
}
