CREATE TABLE "dashboard_alerts" (
  "id" TEXT NOT NULL,
  "alert_type" TEXT NOT NULL,
  "run_id" TEXT NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL,
  "occurred_at_iso" TEXT NOT NULL,
  "error_code" TEXT,
  "message" TEXT,
  "remediation_commands_json" JSONB,
  "findings_count" INTEGER,
  "affected_notebooks_json" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "dashboard_alerts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "dashboard_alerts_run_id_idx" ON "dashboard_alerts"("run_id");
CREATE INDEX "dashboard_alerts_alert_type_idx" ON "dashboard_alerts"("alert_type");
CREATE INDEX "dashboard_alerts_occurred_at_idx" ON "dashboard_alerts"("occurred_at");
