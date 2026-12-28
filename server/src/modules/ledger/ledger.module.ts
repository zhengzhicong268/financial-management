import { Module } from '@nestjs/common'
import { CompanySettingsController, ExpensesController, InvoicesController, ReimbursementsController } from './ledger.controller'
import { LedgerService } from './ledger.service'

@Module({
  controllers: [CompanySettingsController, InvoicesController, ExpensesController, ReimbursementsController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
