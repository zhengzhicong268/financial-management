ALTER TABLE "companies" ADD COLUMN "annualBudgetCents" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "expenses"
    ADD COLUMN "departmentId" UUID,
    ADD COLUMN "departmentName" TEXT NOT NULL DEFAULT '';

CREATE TABLE "department_budgets" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL DEFAULT 0,
    "budgetCents" BIGINT NOT NULL DEFAULT 0,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "department_budgets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "department_budgets_period_check" CHECK ("month" >= 0 AND "month" <= 12 AND "year" >= 2000 AND "year" <= 2200),
    CONSTRAINT "department_budgets_amount_check" CHECK ("budgetCents" >= 0)
);

CREATE INDEX "expenses_companyId_departmentId_expenseDate_idx" ON "expenses"("companyId", "departmentId", "expenseDate");
CREATE UNIQUE INDEX "department_budgets_companyId_departmentId_year_month_key" ON "department_budgets"("companyId", "departmentId", "year", "month");
CREATE INDEX "department_budgets_companyId_departmentId_year_idx" ON "department_budgets"("companyId", "departmentId", "year");

ALTER TABLE "expenses" ADD CONSTRAINT "expenses_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "department_budgets" ADD CONSTRAINT "department_budgets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_budgets" ADD CONSTRAINT "department_budgets_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
