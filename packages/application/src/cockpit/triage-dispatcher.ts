import {
  CockpitTriageCommandDtoSchema,
  type CockpitTriageCommandDto
} from '@cockpit/contracts';
import {
  DomainValidationError,
  type IsoDateTimeString,
  type SnoozeTarget
} from '@cockpit/domain';
import type { ReferenceFactCommandHandler } from '../reference/reference-handlers.js';
import type { TaskLifecycleCommandHandler } from '../tasks/lifecycle-handlers.js';
import type { TaskMergeHandler } from '../tasks/merge-handlers.js';

export interface ExecuteCockpitTriageInput {
  readonly command: CockpitTriageCommandDto;
  readonly now: IsoDateTimeString;
  readonly timeZone?: string;
  readonly wakeTime?: string;
}

export class ExecuteCockpitTriageCommandUseCase {
  constructor(
    private readonly taskLifecycleHandler: TaskLifecycleCommandHandler,
    private readonly taskMergeHandler: TaskMergeHandler,
    private readonly referenceFactHandler: ReferenceFactCommandHandler
  ) {}

  async execute(input: ExecuteCockpitTriageInput): Promise<unknown> {
    const parsed = CockpitTriageCommandDtoSchema.safeParse(input.command);
    if (!parsed.success) {
      throw new DomainValidationError(
        `Invalid cockpit triage command: ${parsed.error.issues.map((i) => i.message).join('; ')}`
      );
    }

    const cmd = parsed.data;

    switch (cmd.type) {
      case 'COMPLETE_TASK':
        return this.taskLifecycleHandler.completeTask({
          taskId: cmd.taskId,
          now: input.now
        });

      case 'SNOOZE_TASK': {
        let target: SnoozeTarget;
        if (cmd.preset !== undefined) {
          target = { kind: 'preset', preset: cmd.preset };
        } else if (cmd.wakeDate !== undefined) {
          target = { kind: 'custom_date', wakeDate: cmd.wakeDate };
        } else {
          target = {
            kind: 'explicit_iso',
            snoozedUntil: cmd.snoozedUntil as IsoDateTimeString
          };
        }

        return this.taskLifecycleHandler.snoozeTask({
          taskId: cmd.taskId,
          target,
          now: input.now,
          timeZone: input.timeZone,
          wakeTime: input.wakeTime
        });
      }

      case 'DISMISS_TASK':
        return this.taskLifecycleHandler.dismissTask({
          taskId: cmd.taskId,
          now: input.now
        });

      case 'REOPEN_TASK':
        return this.taskLifecycleHandler.reopenTask({ taskId: cmd.taskId });

      case 'CHASED_TASK_FOLLOWUP':
        return this.taskLifecycleHandler.recordTaskChased({
          taskId: cmd.taskId,
          chasedAt: input.now,
          timeZone: input.timeZone
        });

      case 'UNDO_TASK_TRIAGE':
        return this.taskLifecycleHandler.undoTriage({
          token: cmd.token,
          now: input.now
        });

      case 'UPDATE_TASK_FIELDS':
        return this.taskLifecycleHandler.editTaskFields({
          taskId: cmd.taskId,
          patch: {
            ...(cmd.title !== undefined ? { title: cmd.title } : {}),
            ...(cmd.details !== undefined ? { details: cmd.details } : {}),
            ...(cmd.subtopic !== undefined ? { subtopic: cmd.subtopic } : {}),
            ...(cmd.priority !== undefined ? { priority: cmd.priority } : {}),
            ...(cmd.primaryPillar !== undefined
              ? { primaryPillar: cmd.primaryPillar }
              : {}),
            ...(cmd.dueDate !== undefined ? { dueDate: cmd.dueDate } : {}),
            ...(cmd.owner !== undefined ? { owner: cmd.owner } : {}),
            ...(cmd.nextChaseDate !== undefined
              ? { nextChaseDate: cmd.nextChaseDate }
              : {})
          },
          editedAt: input.now,
          timeZone: input.timeZone
        });

      case 'UNLOCK_TASK_FIELDS':
        return this.taskLifecycleHandler.unlockTaskFields({
          taskId: cmd.taskId,
          fields: cmd.fields
        });

      case 'MERGE_TASK':
        return this.taskMergeHandler.mergeDuplicateTask({
          sourceTaskId: cmd.sourceTaskId,
          targetTaskId: cmd.targetTaskId
        });

      case 'UNMERGE_TASK':
        return this.taskMergeHandler.unmergeDuplicateTask({
          taskId: cmd.taskId
        });

      case 'ACKNOWLEDGE_NEEDS_REVIEW':
        return this.taskLifecycleHandler.acknowledgeNeedsReview({
          taskIds: cmd.taskIds
        });

      case 'TOGGLE_REFERENCE_FACT_PIN':
        return this.referenceFactHandler.toggleReferenceFactPin({
          factId: cmd.factId,
          pinned: cmd.pinned
        });

      case 'UPDATE_REFERENCE_FACT':
        return this.referenceFactHandler.editReferenceFactFields({
          factId: cmd.factId,
          patch: {
            ...(cmd.category !== undefined ? { category: cmd.category } : {}),
            ...(cmd.label !== undefined ? { label: cmd.label } : {}),
            ...(cmd.value !== undefined ? { value: cmd.value } : {}),
            ...(cmd.subtopic !== undefined ? { subtopic: cmd.subtopic } : {}),
            ...(cmd.primaryPillar !== undefined
              ? { primaryPillar: cmd.primaryPillar }
              : {}),
            ...(cmd.pinned !== undefined ? { pinned: cmd.pinned } : {})
          }
        });

      case 'UNLOCK_REFERENCE_FACT_FIELDS':
        return this.referenceFactHandler.unlockReferenceFactFields({
          factId: cmd.factId,
          fields: cmd.fields
        });

      case 'ARCHIVE_REFERENCE_FACT':
        return this.referenceFactHandler.archiveReferenceFact({
          factId: cmd.factId,
          archivedAt: input.now
        });

      case 'RESTORE_REFERENCE_FACT':
        return this.referenceFactHandler.restoreReferenceFact({
          factId: cmd.factId
        });
    }
  }
}
