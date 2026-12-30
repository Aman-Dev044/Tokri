import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { LIVE_TRACKING_STATUSES } from '../../../common/constants/order-status.enum';
import { point } from '../../../database/schemas/geo-point';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
} from '../../../database/schemas/delivery-partner.schema';
import { Order, OrderDocument } from '../../../database/schemas/order.schema';
import type { CustomerLocationUpdatedPayload } from '../../../realtime/realtime.events';
import { RealtimeService } from '../../../realtime/realtime.service';
import { problem } from '../common/problem';
import { ShareLocationDto } from './dto';

export interface LiveLocationAck {
  sharing: boolean;
  at: string;
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE CUSTOMER SHARES WHERE THEY ARE WITH THEIR RIDER
 * ════════════════════════════════════════════════════════════════════════
 *
 * The other half of live tracking. The rider's position already reaches
 * the customer through `delivery.location_updated`; this sends the
 * customer's position the other way, so a rider can find someone who is
 * waiting at the gate rather than at the pin they dropped last month.
 *
 * ── Opt-in, one order, one rider ────────────────────────────────────────
 * Nothing is sent unless the customer turns sharing on for this order.
 * The fix goes to the rider's own user room — never the order room, which
 * the vendor, its staff and admins can also join — and it is stored on
 * the order `select: false`, overwritten each time, with no trail.
 *
 * ── Only while a rider is on the way ────────────────────────────────────
 * Accepted in ASSIGNED, PICKED_UP and OUT_FOR_DELIVERY only (409
 * `LIVE_LOCATION_NOT_ACTIVE` otherwise). The rider's read is gated on the
 * same statuses, and the position is cleared on delivery.
 */
@Injectable()
export class OrderLiveLocationService {
  constructor(
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(DeliveryPartner.name)
    private readonly partners: Model<DeliveryPartnerDocument>,
    private readonly realtime: RealtimeService,
  ) {}

  async share(
    customerId: string,
    orderId: string,
    dto: ShareLocationDto,
  ): Promise<LiveLocationAck> {
    const order = await this.activeOrder(customerId, orderId);
    const now = new Date();

    await this.orders
      .updateOne(
        { _id: order._id },
        {
          $set: {
            customerLiveLocation: {
              location: point(dto.lng, dto.lat),
              at: now,
              accuracy: dto.accuracy ?? null,
            },
          },
        },
      )
      .exec();

    await this.tellRider(order.deliveryPartnerId, {
      orderId: order._id.toString(),
      sharing: true,
      lat: dto.lat,
      lng: dto.lng,
      accuracy: dto.accuracy ?? null,
      at: now.toISOString(),
    });

    return { sharing: true, at: now.toISOString() };
  }

  /**
   * Stop sharing. Allowed in any status and idempotent: a customer who
   * taps "stop" after the order was delivered gets a 200, not an error
   * about a state they cannot see.
   */
  async stop(customerId: string, orderId: string): Promise<LiveLocationAck> {
    const order = await this.ownOrder(customerId, orderId);
    const now = new Date();

    await this.orders
      .updateOne({ _id: order._id }, { $set: { customerLiveLocation: null } })
      .exec();

    if (LIVE_TRACKING_STATUSES.includes(order.status)) {
      await this.tellRider(order.deliveryPartnerId, {
        orderId: order._id.toString(),
        sharing: false,
        lat: null,
        lng: null,
        accuracy: null,
        at: now.toISOString(),
      });
    }

    return { sharing: false, at: now.toISOString() };
  }

  private async ownOrder(
    customerId: string,
    orderId: string,
  ): Promise<Pick<OrderDocument, '_id' | 'status' | 'deliveryPartnerId'>> {
    if (!Types.ObjectId.isValid(orderId)) {
      throw new NotFoundException('Order not found');
    }
    const order = await this.orders
      .findOne({
        _id: new Types.ObjectId(orderId),
        customerId: new Types.ObjectId(customerId),
      })
      .select('_id status deliveryPartnerId')
      .exec();
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async activeOrder(customerId: string, orderId: string) {
    const order = await this.ownOrder(customerId, orderId);
    if (
      !LIVE_TRACKING_STATUSES.includes(order.status) ||
      !order.deliveryPartnerId
    ) {
      throw new ConflictException(
        problem(
          'LIVE_LOCATION_NOT_ACTIVE',
          'You can share your location once a rider is on the way, until the order is delivered.',
          { status: order.status },
        ),
      );
    }
    return order;
  }

  private async tellRider(
    partnerId: Types.ObjectId | null | undefined,
    payload: CustomerLocationUpdatedPayload,
  ): Promise<void> {
    if (!partnerId) return;
    const partner = await this.partners
      .findById(partnerId)
      .select('userId')
      .lean<{ userId: Types.ObjectId } | null>()
      .exec();
    if (!partner) return;
    this.realtime.emitToUser(
      partner.userId.toString(),
      'customer.location_updated',
      payload,
    );
  }
}
