-- AlterEnum
ALTER TYPE "InvoiceSource" ADD VALUE IF NOT EXISTS 'OFD';

-- CreateTable
CREATE TABLE "bank_statement_lines" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "tradeDate" DATE NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "counterparty" TEXT NOT NULL DEFAULT '',
    "direction" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "balanceCents" BIGINT,
    "serialNo" TEXT NOT NULL DEFAULT '',
    "lineHash" TEXT NOT NULL,
    "sourceFileName" TEXT NOT NULL DEFAULT '',
    "reconciled" BOOLEAN NOT NULL DEFAULT false,
    "matchedEntryId" TEXT,
    "matchNote" TEXT NOT NULL DEFAULT '',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_statement_lines_companyId_tradeDate_idx" ON "bank_statement_lines"("companyId", "tradeDate");

-- CreateIndex
CREATE INDEX "bank_statement_lines_companyId_reconciled_idx" ON "bank_statement_lines"("companyId", "reconciled");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_companyId_lineHash_key" ON "bank_statement_lines"("companyId", "lineHash");
