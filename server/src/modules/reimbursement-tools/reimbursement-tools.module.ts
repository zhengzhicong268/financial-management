import { Module } from '@nestjs/common'
import { LedgerModule } from '../ledger/ledger.module'
import { AttachmentsModule } from '../attachments/attachments.module'
import { ReimbursementToolsController } from './reimbursement-tools.controller'
import { ReimbursementToolsService } from './reimbursement-tools.service'

@Module({
  imports: [LedgerModule, AttachmentsModule],
  controllers: [ReimbursementToolsController],
  providers: [ReimbursementToolsService],
})
export class ReimbursementToolsModule {}
