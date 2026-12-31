import type { IAlertChannelPort } from '@cockpit/application';
import type { SecurityAlertDto, SyncFailureAlertDto } from '@cockpit/contracts';

export class CompositeAlertChannelAdapter implements IAlertChannelPort {
  private readonly channels: readonly IAlertChannelPort[];

  constructor(channels: readonly IAlertChannelPort[]) {
    this.channels = [...channels];
  }

  async notifySyncFailure(alert: SyncFailureAlertDto): Promise<void> {
    for (const channel of this.channels) {
      await channel.notifySyncFailure(alert);
    }
  }

  async notifySecurityFindings(alert: SecurityAlertDto): Promise<void> {
    for (const channel of this.channels) {
      await channel.notifySecurityFindings(alert);
    }
  }
}
