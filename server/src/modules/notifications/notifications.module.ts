import { Module } from '@nestjs/common'
import { FeedbackController, NotificationsController } from './notifications.controller'
import { NotificationsService } from './notifications.service'

@Module({ controllers: [NotificationsController, FeedbackController], providers: [NotificationsService] })
export class NotificationsModule {}
