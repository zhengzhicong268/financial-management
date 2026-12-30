import { Module } from '@nestjs/common'
import { CashFlowController } from './cashflow.controller'
import { CashFlowService } from './cashflow.service'
import { BankStatementController } from './bank-statement.controller'
import { BankStatementService } from './bank-statement.service'

@Module({ controllers: [CashFlowController, BankStatementController], providers: [CashFlowService, BankStatementService] })
export class CashFlowModule {}
