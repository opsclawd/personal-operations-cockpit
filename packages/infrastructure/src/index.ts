import type { ICoreRepository } from '@cockpit/application';

export class InMemoryCoreRepository implements ICoreRepository {
  async ping(): Promise<boolean> {
    return true;
  }
}
