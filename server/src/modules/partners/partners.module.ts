import { Module } from '@nestjs/common'
import { BusinessPartnersController, PaymentPlansController } from './partners.controller'
import { PartnersService } from './partners.service'
import { PaymentPlansService } from './payment-plans.service'

@Module({ controllers: [BusinessPartnersController, PaymentPlansController], providers: [PartnersService, PaymentPlansService] })
export class PartnersModule {}
