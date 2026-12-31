import type {
  ReferenceFactDeltaItemDto,
  SyncDeltaEnvelopeDto,
  TaskDeltaItemDto
} from '@cockpit/contracts';
import {
  buildSecurityTaskDeduplicationKey,
  redactSecrets,
  TASK_TITLE_MAX_LENGTH,
  type Pillar,
  type SecretFinding,
  type SourceNotebook,
  type TaskAddDelta
} from '@cockpit/domain';

export interface EnvelopeRedactionResult {
  readonly redactedEnvelope: SyncDeltaEnvelopeDto;
  readonly findings: readonly SecretFinding[];
  readonly redactionCount: number;
}

export interface BuildSecurityTaskDeltasContext {
  readonly notebook: SourceNotebook;
  readonly pillar: Pillar;
  readonly stage: 'pre_extraction' | 'pre_persistence';
}

function clampRedactedTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length <= TASK_TITLE_MAX_LENGTH) {
    return trimmed;
  }
  return trimmed.slice(0, TASK_TITLE_MAX_LENGTH).trimEnd();
}

export function redactSyncDeltaEnvelope(envelope: SyncDeltaEnvelopeDto): EnvelopeRedactionResult {
  const findingsByKey = new Map<string, SecretFinding>();
  let redactionCount = 0;

  const redactStr = (value: string): string => {
    const res = redactSecrets(value);
    redactionCount += res.redactionCount;
    for (const f of res.findings) {
      findingsByKey.set(`${f.secretType}:${f.secretSha256}`, f);
    }
    return res.redactedText;
  };

  const redactOptStr = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : redactStr(value);

  const taskDeltas: TaskDeltaItemDto[] = envelope.taskDeltas.map((item) => {
    switch (item.action) {
      case 'ADD':
        return {
          ...item,
          title: clampRedactedTitle(redactStr(item.title)),
          details: redactOptStr(item.details),
          subtopic: redactOptStr(item.subtopic)
        };
      case 'UPDATE':
        return {
          ...item,
          title:
            item.title !== undefined ? clampRedactedTitle(redactStr(item.title)) : undefined,
          details: redactOptStr(item.details),
          subtopic: redactOptStr(item.subtopic)
        };
      case 'MARK_DONE':
        return {
          ...item,
          reason: redactOptStr(item.reason)
        };
      case 'NO_CHANGE':
        return item;
    }
  });

  const factDeltas: ReferenceFactDeltaItemDto[] = envelope.factDeltas.map((item) => {
    switch (item.action) {
      case 'ADD':
      case 'SUPERSEDE':
        return {
          ...item,
          label: redactStr(item.label),
          value: redactStr(item.value),
          subtopic: redactOptStr(item.subtopic)
        };
      case 'UPDATE':
        return {
          ...item,
          label: redactOptStr(item.label),
          value: redactOptStr(item.value),
          subtopic: redactOptStr(item.subtopic)
        };
      case 'NO_CHANGE':
        return item;
    }
  });

  const pillarBrief =
    envelope.pillarBrief !== undefined
      ? {
          ...envelope.pillarBrief,
          summary: redactStr(envelope.pillarBrief.summary)
        }
      : undefined;

  return Object.freeze({
    redactedEnvelope: {
      ...envelope,
      taskDeltas,
      factDeltas,
      pillarBrief
    },
    findings: Object.freeze(Array.from(findingsByKey.values())),
    redactionCount
  });
}

export function buildSecurityTaskDeltas(
  findings: readonly SecretFinding[],
  context: BuildSecurityTaskDeltasContext
): readonly TaskAddDelta[] {
  const unique = new Map<string, SecretFinding>();
  for (const finding of findings) {
    const dedupKey = buildSecurityTaskDeduplicationKey(
      context.notebook.notebookId,
      finding.secretType,
      finding.secretSha256
    );
    if (!unique.has(dedupKey)) {
      unique.set(dedupKey, finding);
    }
  }

  const deltas: TaskAddDelta[] = [];
  for (const [deduplicationKey, finding] of unique.entries()) {
    const rawTitle = `Review redacted ${finding.secretType} in ${context.notebook.notebookName}`;
    deltas.push({
      action: 'ADD',
      title: clampRedactedTitle(rawTitle),
      details: `Detected and redacted ${finding.secretType} during ${context.stage} sync stage in notebook "${context.notebook.notebookName}" (${context.notebook.notebookId}). SHA-256: ${finding.secretSha256.slice(0, 12)}.`,
      priority: 'P1',
      primaryPillar: context.pillar,
      owner: 'me',
      sourceNotebooks: [context.notebook],
      deduplicationKey
    });
  }

  return Object.freeze(deltas);
}
