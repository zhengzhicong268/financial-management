-- AlterTable
ALTER TABLE "payment_plans" ADD COLUMN "paymentDate" DATE;

-- CreateTable
CREATE TABLE "voucher_configs" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "bankSubject" TEXT NOT NULL DEFAULT '1002 银行存款',
    "incomeSubject" TEXT NOT NULL DEFAULT '5001 主营业务收入',
    "taxSubject" TEXT NOT NULL DEFAULT '2221.01 应交税费-应交增值税（进项税额）',
    "salarySubject" TEXT NOT NULL DEFAULT '5602.01 管理费用-工资',
    "withholdingSubject" TEXT NOT NULL DEFAULT '2241 其他应付款-代扣社保及个税',
    "separateTax" BOOLEAN NOT NULL DEFAULT false,
    "categoryMap" JSONB NOT NULL DEFAULT '{}',
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voucher_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "voucher_configs_companyId_key" ON "voucher_configs"("companyId");
