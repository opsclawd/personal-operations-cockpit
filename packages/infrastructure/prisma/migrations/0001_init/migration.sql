-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('P1', 'P2', 'P3');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('open', 'snoozed', 'done', 'dismissed', 'merged');

-- CreateEnum
CREATE TYPE "TaskCompletionSource" AS ENUM ('manual', 'sync');

-- CreateEnum
CREATE TYPE "ReferenceFactCategory" AS ENUM ('Date', 'Amount', 'Terms', 'Vendor', 'Account', 'Constraint');

-- CreateEnum
CREATE TYPE "ReferenceFactStatus" AS ENUM ('active', 'superseded', 'archived');

-- CreateEnum
CREATE TYPE "SyncRunStatus" AS ENUM ('running', 'succeeded', 'failed_auth', 'failed_extraction');

-- CreateSequence
CREATE SEQUENCE "task_id_seq" START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

-- CreateSequence
CREATE SEQUENCE "reference_fact_id_seq" START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

-- CreateTable
CREATE TABLE "tasks" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "subtopic" TEXT,
    "priority" "TaskPriority" NOT NULL,
    "primary_pillar" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "status" "TaskStatus" NOT NULL,
    "due_date" TEXT,
    "snoozed_until" TIMESTAMPTZ(3),
    "snoozed_until_iso" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "completed_at_iso" TEXT,
    "completion_source" "TaskCompletionSource",
    "dismissed_at" TIMESTAMPTZ(3),
    "dismissed_at_iso" TEXT,
    "merged_into_task_id" TEXT,
    "aliases_json" JSONB NOT NULL,
    "locked_fields_json" JSONB NOT NULL,
    "source_notebooks_json" JSONB NOT NULL,
    "needs_review" BOOLEAN NOT NULL DEFAULT false,
    "last_synced_at" TIMESTAMPTZ(3) NOT NULL,
    "last_synced_at_iso" TEXT NOT NULL,
    "next_chase_date" TEXT,
    "last_chased_at" TIMESTAMPTZ(3),
    "last_chased_at_iso" TEXT,
    "deduplication_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_facts" (
    "id" TEXT NOT NULL,
    "category" "ReferenceFactCategory" NOT NULL,
    "label" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "subtopic" TEXT,
    "primary_pillar" TEXT NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "locked_fields_json" JSONB NOT NULL,
    "status" "ReferenceFactStatus" NOT NULL,
    "superseded_by_fact_id" TEXT,
    "supersedes_fact_id" TEXT,
    "source_notebooks_json" JSONB NOT NULL,
    "last_synced_at" TIMESTAMPTZ(3) NOT NULL,
    "last_synced_at_iso" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reference_facts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pillar_status_briefs" (
    "pillar" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "source_notebooks_json" JSONB NOT NULL,
    "last_synced_at" TIMESTAMPTZ(3) NOT NULL,
    "last_synced_at_iso" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pillar_status_briefs_pkey" PRIMARY KEY ("pillar")
);

-- CreateTable
CREATE TABLE "notebook_sync_states" (
    "notebook_id" TEXT NOT NULL,
    "notebook_name" TEXT NOT NULL,
    "pillar" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at_iso" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "persisted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notebook_sync_states_pkey" PRIMARY KEY ("notebook_id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "run_id" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "started_at_iso" TEXT NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "finished_at_iso" TEXT,
    "status" "SyncRunStatus" NOT NULL,
    "pillars_checked" INTEGER NOT NULL,
    "tasks_added" INTEGER NOT NULL,
    "tasks_updated" INTEGER NOT NULL,
    "tasks_completed" INTEGER NOT NULL,
    "facts_added" INTEGER NOT NULL,
    "facts_updated" INTEGER NOT NULL,
    "facts_completed" INTEGER NOT NULL,
    "redaction_count" INTEGER NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT,
    "error_summary" TEXT,
    "pillar_errors_json" JSONB,
    "remediation_hint" TEXT,
    "notebook_states_json" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("run_id")
);

-- CreateTable
CREATE TABLE "sync_leases" (
    "lease_key" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "acquired_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sync_leases_pkey" PRIMARY KEY ("lease_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "tasks_deduplication_key_key" ON "tasks"("deduplication_key");

-- CreateIndex
CREATE INDEX "tasks_primary_pillar_idx" ON "tasks"("primary_pillar");

-- CreateIndex
CREATE INDEX "tasks_status_idx" ON "tasks"("status");

-- CreateIndex
CREATE INDEX "tasks_needs_review_idx" ON "tasks"("needs_review");

-- CreateIndex
CREATE INDEX "tasks_completed_at_idx" ON "tasks"("completed_at");

-- CreateIndex
CREATE INDEX "reference_facts_primary_pillar_idx" ON "reference_facts"("primary_pillar");

-- CreateIndex
CREATE INDEX "reference_facts_status_idx" ON "reference_facts"("status");

-- CreateIndex
CREATE INDEX "reference_facts_category_idx" ON "reference_facts"("category");

-- CreateIndex
CREATE INDEX "reference_facts_pinned_idx" ON "reference_facts"("pinned");

-- CreateIndex
CREATE INDEX "sync_runs_started_at_idx" ON "sync_runs"("started_at");

-- CreateIndex
CREATE INDEX "sync_runs_status_idx" ON "sync_runs"("status");
