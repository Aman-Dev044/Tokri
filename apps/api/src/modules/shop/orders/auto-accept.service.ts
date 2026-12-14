import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { OrderStatus } from '../../../common/constants/order-status.enum';
import { Order, OrderDocument } from '../../../database/schemas/order.schema';
import { Vendor, VendorDocument } from '../../../database/schemas/vendor.schema';
import { AuditService } from '../../admin/audit/audit.service';

export const AUTO_ACCEPT_REASON = 'Auto-accepted (store setting)';

/**
 * The store's "Auto Accept Orders" switch.
 *
 * Called at the two moments an order becomes real for the store: a COD
 * order straight after checkout commits, and an online order once its
 * payment is confirmed. Never before payment — accepting an order nobody
 * has paid for would have the store pack goods for a checkout that may
 * still be abandoned.
 *
 * The update is conditional on `status: PLACED`, so it cannot race a
 * human tapping Accept or Reject, or a customer cancelling: whoever moves
 * the order first wins and this becomes a no-op. Never throws — a failed
 * auto-accept leaves the order PLACED for a person to accept, which is
 * exactly what would have happened with the switch off.
 */
@Injectable()
export class OrderAutoAcceptService {
  private readonly logger = new Logger(OrderAutoAcceptService.name);

  constructor(
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    private readonly audit: AuditService,
  ) {}

  /** True when this call moved the order to ACCEPTED. */
  async run(orderId: Types.ObjectId, vendorId: Types.ObjectId): Promise<boolean> {
    try {
      const vendor = await this.vendors
        .findById(vendorId)
        .select('autoAcceptOrders')
        .lean<{ autoAcceptOrders?: boolean } | null>()
        .exec();
      if (!vendor?.autoAcceptOrders) return false;

      const at = new Date();
      const moved = await this.orders
        .updateOne(
          { _id: orderId, vendorId, status: OrderStatus.PLACED },
          {
            $set: { status: OrderStatus.ACCEPTED, acceptedAt: at },
            $push: {
              statusHistory: {
                from: OrderStatus.PLACED,
                to: OrderStatus.ACCEPTED,
                byUserId: null,
                byRole: null,
                reason: AUTO_ACCEPT_REASON,
                at,
              },
            },
          },
        )
        .exec();
      if (moved.modifiedCount !== 1) return false;

      await this.audit.record({
        action: 'vendor.order.auto_accept',
        entity: 'Order',
        entityId: orderId.toString(),
        before: { status: OrderStatus.PLACED },
        after: { status: OrderStatus.ACCEPTED },
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Auto-accept failed for order ${orderId.toString()}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
