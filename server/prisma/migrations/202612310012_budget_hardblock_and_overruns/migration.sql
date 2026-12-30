ALTER TABLE "department_budgets"
    ADD COLUMN "warnPct" INTEGER NOT NULL DEFAULT 80,
    ADD COLUMN "hardBlock" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "notifications"
    ADD COLUMN "category" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "departmentId" UUID;

CREATE TABLE "budget_overrun_requests" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "companyId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL DEFAULT 0,
    "currentBudgetCents" BIGINT NOT NULL DEFAULT 0,
    "proposedBudgetCents" BIGINT NOT NULL,
    "appliedPreviousBudgetCents" BIGINT,
    "appliedBudgetCents" BIGINT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_MANAGER',
    "applicantUserId" UUID NOT NULL,
    "applicantName" TEXT NOT NULL,
    "managerReviewedById" UUID,
    "managerReviewedAt" TIMESTAMP(3),
    "managerReviewNote" TEXT NOT NULL DEFAULT '',
    "financeReviewedById" UUID,
    "financeReviewedAt" TIMESTAMP(3),
    "financeReviewNote" TEXT NOT NULL DEFAULT '',
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_overrun_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "budget_overrun_requests_period_check" CHECK ("month" >= 0 AND "month" <= 12 AND "year" >= 2000 AND "year" <= 2100),
    CONSTRAINT "budget_overrun_requests_amount_check" CHECK ("currentBudgetCents" >= 0 AND "proposedBudgetCents" >= 0)
);

ALTER TABLE "department_budgets" ADD CONSTRAINT "department_budgets_warn_pct_check" CHECK ("warnPct" >= 10 AND "warnPct" <= 100);
CREATE UNIQUE INDEX "budget_overrun_requests_companyId_code_key" ON "budget_overrun_requests"("companyId", "code");
CREATE INDEX "budget_overrun_requests_companyId_status_createdAt_idx" ON "budget_overrun_requests"("companyId", "status", "createdAt");
CREATE INDEX "budget_overrun_requests_departmentId_year_month_idx" ON "budget_overrun_requests"("departmentId", "year", "month");

ALTER TABLE "budget_overrun_requests" ADD CONSTRAINT "budget_overrun_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "budget_overrun_requests" ADD CONSTRAINT "budget_overrun_requests_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
