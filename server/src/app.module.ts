import { Module } from '@nestjs/common'
import { APP_FILTER, APP_GUARD } from '@nestjs/core'
import { ConfigModule } from '@nestjs/config'
import { AuthGuard } from './common/auth.guard'
import { HttpExceptionFilter } from './common/http-exception.filter'
import { validateEnv } from './config/env'
import { PrismaModule } from './prisma/prisma.module'
import { AccountsModule } from './modules/accounts/accounts.module'
import { AuthModule } from './modules/auth/auth.module'
import { HealthModule } from './modules/health/health.module'
import { RepairsModule } from './modules/repairs/repairs.module'
import { LedgerModule } from './modules/ledger/ledger.module'
import { AttachmentsModule } from './modules/attachments/attachments.module'
import { AccountRequestsModule } from './modules/account-requests/account-requests.module'
import { CompaniesModule } from './modules/companies/companies.module'
import { BackupModule } from './modules/backup/backup.module'
import { ReimbursementToolsModule } from './modules/reimbursement-tools/reimbursement-tools.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { CashFlowModule } from './modules/cashflow/cashflow.module'
import { RequestsModule } from './modules/requests/requests.module'
import { NotificationsModule } from './modules/notifications/notifications.module'
import { PayrollModule } from './modules/payroll/payroll.module'
import { DownloadsModule } from './modules/downloads/downloads.module'
import { PartnersModule } from './modules/partners/partners.module'
import { VouchersModule } from './modules/vouchers/vouchers.module'
import { ApprovalRulesModule } from './modules/approval-rules/approval-rules.module'
import { DepartmentsModule } from './modules/departments/departments.module'
import { BudgetsModule } from './modules/budgets/budgets.module'

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    AuthModule,
    AccountsModule,
    RepairsModule,
    LedgerModule,
    AttachmentsModule,
    AccountRequestsModule,
    CompaniesModule,
    BackupModule,
    ReimbursementToolsModule,
    ProjectsModule,
    CashFlowModule,
    RequestsModule,
    NotificationsModule,
    PayrollModule,
    HealthModule,
    DownloadsModule,
    PartnersModule,
    VouchersModule,
    ApprovalRulesModule,
    DepartmentsModule,
    BudgetsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}
