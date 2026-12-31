import { Module } from '@nestjs/common'
import { BudgetsController } from './budgets.controller'
import { BudgetsService } from './budgets.service'
import { BudgetOverrunsService } from './budget-overruns.service'
import { BudgetAnalyticsService } from './budget-analytics.service'

@Module({
  controllers: [BudgetsController],
  providers: [BudgetsService, BudgetOverrunsService, BudgetAnalyticsService],
})
export class BudgetsModule {}
