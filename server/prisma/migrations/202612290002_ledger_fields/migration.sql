-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "fileName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "rawText" TEXT;

-- 同一笔费用在同一时间最多出现在一个未释放的报销明细中（含已报销，防止重复报销）
CREATE UNIQUE INDEX "reimbursement_items_one_active_per_expense" ON "reimbursement_items"("expenseId") WHERE "releasedAt" IS NULL;
