CREATE TABLE "approval_rules" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "thresholdCents" BIGINT NOT NULL DEFAULT 50000,
    "forbidSelfApproval" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_rules_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "reimbursements" ADD COLUMN "approvalLevel" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "approvalStepsRequired" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "level1ApproverName" TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX "approval_rules_companyId_key" ON "approval_rules"("companyId");

ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
