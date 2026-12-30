-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "projectId" UUID,
ADD COLUMN     "requestId" UUID;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "direction" TEXT NOT NULL DEFAULT 'INBOUND';

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "department" TEXT NOT NULL DEFAULT '',
    "budgetCents" BIGINT NOT NULL DEFAULT 0,
    "warnPct" INTEGER NOT NULL DEFAULT 80,
    "hardBlock" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_requests" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "amountCents" BIGINT NOT NULL,
    "plannedDate" DATE,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "applicantUserId" UUID NOT NULL,
    "applicantName" TEXT NOT NULL,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT NOT NULL DEFAULT '',
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_flow_entries" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "direction" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "entryDate" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "counterparty" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "sourceType" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceId" TEXT,
    "createdById" UUID NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_flow_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "recipientUserId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT NOT NULL DEFAULT '',
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "submitterUserId" UUID NOT NULL,
    "submitterName" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "pagePath" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "reply" TEXT NOT NULL DEFAULT '',
    "repliedById" UUID,
    "repliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_configs" (
    "companyId" UUID NOT NULL,
    "pensionRateBp" INTEGER NOT NULL DEFAULT 800,
    "medicalRateBp" INTEGER NOT NULL DEFAULT 200,
    "medicalFixedCents" INTEGER NOT NULL DEFAULT 1000,
    "unemploymentRateBp" INTEGER NOT NULL DEFAULT 50,
    "housingFundRateBp" INTEGER NOT NULL DEFAULT 1000,
    "companyHousingFundRateBp" INTEGER NOT NULL DEFAULT 1000,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_configs_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "employee_salary_profiles" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "employeeType" TEXT NOT NULL DEFAULT 'REGULAR',
    "baseSalaryCents" BIGINT NOT NULL DEFAULT 0,
    "socialBaseCents" BIGINT NOT NULL DEFAULT 0,
    "housingBaseCents" BIGINT NOT NULL DEFAULT 0,
    "extraDeductionCents" BIGINT NOT NULL DEFAULT 0,
    "otherDeductionCents" BIGINT NOT NULL DEFAULT 0,
    "notes" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_salary_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_records" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "employeeNameSnapshot" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "employeeType" TEXT NOT NULL,
    "grossCents" BIGINT NOT NULL,
    "pensionCents" BIGINT NOT NULL DEFAULT 0,
    "medicalCents" BIGINT NOT NULL DEFAULT 0,
    "unemploymentCents" BIGINT NOT NULL DEFAULT 0,
    "socialInsuranceCents" BIGINT NOT NULL DEFAULT 0,
    "housingFundCents" BIGINT NOT NULL DEFAULT 0,
    "extraDeductionCents" BIGINT NOT NULL DEFAULT 0,
    "otherDeductionCents" BIGINT NOT NULL DEFAULT 0,
    "cumulativeIncomeCents" BIGINT NOT NULL DEFAULT 0,
    "cumulativeDeductionCents" BIGINT NOT NULL DEFAULT 0,
    "taxableIncomeCents" BIGINT NOT NULL DEFAULT 0,
    "taxCents" BIGINT NOT NULL DEFAULT 0,
    "netCents" BIGINT NOT NULL DEFAULT 0,
    "companyHousingFundCents" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "paymentDate" DATE,
    "paidAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_companyId_name_key" ON "projects"("companyId", "name");

-- CreateIndex
CREATE INDEX "business_requests_companyId_status_idx" ON "business_requests"("companyId", "status");

-- CreateIndex
CREATE INDEX "business_requests_companyId_applicantUserId_idx" ON "business_requests"("companyId", "applicantUserId");

-- CreateIndex
CREATE UNIQUE INDEX "business_requests_companyId_code_key" ON "business_requests"("companyId", "code");

-- CreateIndex
CREATE INDEX "cash_flow_entries_companyId_entryDate_idx" ON "cash_flow_entries"("companyId", "entryDate");

-- CreateIndex
CREATE UNIQUE INDEX "cash_flow_entries_companyId_sourceType_sourceId_key" ON "cash_flow_entries"("companyId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "notifications_recipientUserId_readAt_createdAt_idx" ON "notifications"("recipientUserId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "feedback_companyId_createdAt_idx" ON "feedback"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_profiles_companyId_userId_key" ON "employee_salary_profiles"("companyId", "userId");

-- CreateIndex
CREATE INDEX "payroll_records_companyId_period_status_idx" ON "payroll_records"("companyId", "period", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_records_companyId_userId_period_key" ON "payroll_records"("companyId", "userId", "period");

