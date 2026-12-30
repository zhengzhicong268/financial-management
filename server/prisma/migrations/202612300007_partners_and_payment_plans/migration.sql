-- CreateTable
CREATE TABLE "business_partners" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'SUPPLIER',
    "name" TEXT NOT NULL,
    "taxId" TEXT NOT NULL DEFAULT '',
    "contactName" TEXT NOT NULL DEFAULT '',
    "contactPhone" TEXT NOT NULL DEFAULT '',
    "bankName" TEXT NOT NULL DEFAULT '',
    "bankAccount" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT '其他',
    "notes" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_plans" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "partnerId" UUID,
    "partnerName" TEXT NOT NULL,
    "invoiceId" UUID,
    "title" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "plannedDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paymentMethod" TEXT NOT NULL DEFAULT '银行转账',
    "paymentReference" TEXT NOT NULL DEFAULT '',
    "paidAt" TIMESTAMP(3),
    "paidById" UUID,
    "paidByName" TEXT NOT NULL DEFAULT '',
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_partners_companyId_type_idx" ON "business_partners"("companyId", "type");

-- CreateIndex
CREATE INDEX "business_partners_companyId_enabled_idx" ON "business_partners"("companyId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "business_partners_one_active_name" ON "business_partners"("companyId", "name") WHERE "deletedAt" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "payment_plans_companyId_code_key" ON "payment_plans"("companyId", "code");

-- CreateIndex
CREATE INDEX "payment_plans_companyId_status_plannedDate_idx" ON "payment_plans"("companyId", "status", "plannedDate");
