import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import {
  DeliveryPartner,
  DeliveryPartnerSchema,
} from '../../database/schemas/delivery-partner.schema';
import { Issue, IssueSchema } from '../../database/schemas/issue.schema';
import { Order, OrderSchema } from '../../database/schemas/order.schema';
import { Setting, SettingSchema } from '../../database/schemas/setting.schema';
import { AdminAuditModule } from '../admin/audit/audit.module';
import { SupportFaqsService } from './faqs.service';
import { AdminSupportController, SupportController } from './support.controller';
import { SupportService } from './support.service';

/**
 * Help centre (FAQs) and support tickets for the apps. Tickets are the
 * ops queue's `Issue` documents; the admin answers them from
 * `/admin/ops/issues`, which notifies the user who opened the ticket.
 */
@Module({
  imports: [
    AdminAuditModule,
    MongooseModule.forFeature([
      { name: Issue.name, schema: IssueSchema },
      { name: Order.name, schema: OrderSchema },
      { name: DeliveryPartner.name, schema: DeliveryPartnerSchema },
      { name: Setting.name, schema: SettingSchema },
    ]),
  ],
  controllers: [SupportController, AdminSupportController],
  providers: [SupportService, SupportFaqsService],
})
export class SupportModule {}
