import { Module } from '@nestjs/common'
import { BudgetsController } from './budgets.controller'
import { BudgetsService } from './budgets.service'
import { BudgetOverrunsService } from './budget-overruns.service'

@Module({
  controllers: [BudgetsController],
  providers: [BudgetsService, BudgetOverrunsService],
})
export class BudgetsModule {}
