-- AlterTable
ALTER TABLE "companies" ADD COLUMN "inviteCode" TEXT;

-- Backfill existing companies with unique 10-char codes
UPDATE "companies" SET "inviteCode" = upper(substr(md5(id::text || clock_timestamp()::text || random()::text), 1, 10));

-- AlterTable set not null
ALTER TABLE "companies" ALTER COLUMN "inviteCode" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "companies_inviteCode_key" ON "companies"("inviteCode");
