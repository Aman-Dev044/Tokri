import { NotificationType } from '../../database/schemas/notification.schema';

/** What `notify()` needs beyond the target user: type, title, body, data. */
export interface NotificationEvent {
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown> | null;
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  TEMPLATES — order placed, accepted, ready, out for delivery, delivered,
 *  cancelled, refunded
 * ════════════════════════════════════════════════════════════════════════
 *
 * Pure functions: `orderNo` and (where relevant) an amount in, an
 * `NotificationEvent` out. Nothing here reads a database or calls a
 * service, so they are trivially unit-testable and trivially safe —
 * there is no code path by which one of these could end up interpolating
 * an OTP, a password or a token, because none of them accept one as an
 * argument.
 *
 * Wiring these into the order/checkout/vendor-order lifecycle (calling
 * `NotificationsService.notify()` at each transition) is deliberately
 * NOT done here: that touches `shop/checkout`, `shop/orders` and
 * `vendor/orders`, none of which are in this task's scope, and two of
 * those areas have other work in flight concurrently. This file is the
 * ready-to-call surface for whoever wires it up next.
 */
export const NotificationTemplates = {
  orderPlaced(orderNo: string): NotificationEvent {
    return {
      type: NotificationType.ORDER_PLACED,
      title: 'Order placed',
      body: `Your order ${orderNo} has been placed and is waiting for the store to accept it.`,
      data: { orderNo },
    };
  },

  orderAccepted(orderNo: string): NotificationEvent {
    return {
      type: NotificationType.ORDER_ACCEPTED,
      title: 'Order accepted',
      body: `The store has accepted your order ${orderNo} and is preparing it.`,
      data: { orderNo },
    };
  },

  orderReady(orderNo: string): NotificationEvent {
    return {
      type: NotificationType.ORDER_READY,
      title: 'Order ready',
      body: `Your order ${orderNo} is packed and waiting for a delivery partner.`,
      data: { orderNo },
    };
  },

  orderOutForDelivery(orderNo: string): NotificationEvent {
    return {
      type: NotificationType.ORDER_OUT_FOR_DELIVERY,
      title: 'Out for delivery',
      body: `Your order ${orderNo} is on its way.`,
      data: { orderNo },
    };
  },

  orderDelivered(orderNo: string): NotificationEvent {
    return {
      type: NotificationType.ORDER_DELIVERED,
      title: 'Order delivered',
      body: `Your order ${orderNo} has been delivered. Enjoy!`,
      data: { orderNo },
    };
  },

  orderCancelled(orderNo: string, reason?: string | null): NotificationEvent {
    return {
      type: NotificationType.ORDER_CANCELLED,
      title: 'Order cancelled',
      body: reason
        ? `Your order ${orderNo} was cancelled: ${reason}`
        : `Your order ${orderNo} was cancelled.`,
      data: { orderNo },
    };
  },

  /** `amountPaise` — INTEGER PAISE, rendered here only as data, never math. */
  orderRefunded(orderNo: string, amountPaise: number): NotificationEvent {
    return {
      type: NotificationType.ORDER_REFUNDED,
      title: 'Refund processed',
      body: `A refund of ₹${(amountPaise / 100).toFixed(2)} for order ${orderNo} has been initiated.`,
      data: { orderNo, amountPaise },
    };
  },

  orderRejected(orderNo: string, reason?: string | null): NotificationEvent {
    return {
      type: NotificationType.ORDER_REJECTED,
      title: 'Store could not take your order',
      body: reason
        ? `The store could not accept order ${orderNo}: ${reason} Any payment will be refunded.`
        : `The store could not accept order ${orderNo}. Any payment will be refunded.`,
      data: { orderNo },
    };
  },

  orderDeliveryFailed(orderNo: string): NotificationEvent {
    return {
      type: NotificationType.ORDER_DELIVERY_FAILED,
      title: 'Delivery attempt failed',
      body: `We could not deliver order ${orderNo}. Our team will contact you about the next attempt.`,
      data: { orderNo },
    };
  },

  /**
   * To the rider being offered an order. Sent alongside the socket's
   * `delivery.assigned` so a backgrounded app still rings. `payoutPaise` —
   * INTEGER PAISE.
   */
  deliveryOffer(
    assignmentId: string,
    orderNo: string,
    pickup: string,
    payoutPaise: number,
    distanceKm: number | null,
    expiresAt: string,
  ): NotificationEvent {
    const distance = distanceKm === null ? '' : `, ${distanceKm.toFixed(1)} km`;
    return {
      type: NotificationType.DELIVERY_OFFER,
      title: 'New delivery request',
      body: `Pick up order ${orderNo} from ${pickup}${distance}. Earn ₹${rupees(payoutPaise)}. Respond quickly — it expires soon.`,
      data: { assignmentId, orderNo, expiresAt },
    };
  },

  /** To the store's owner and staff. `totalPaise` — INTEGER PAISE. */
  storeNewOrder(orderNo: string, itemCount: number, totalPaise: number): NotificationEvent {
    return {
      type: NotificationType.STORE_NEW_ORDER,
      title: 'New order',
      body: `Order ${orderNo}: ${itemCount} item${itemCount === 1 ? '' : 's'}, ₹${rupees(totalPaise)}. Accept it to start packing.`,
      data: { orderNo, itemCount, totalPaise },
    };
  },

  // ══════════════════════════════════════════════════════════════════
  //  STORE FLOOR
  // ══════════════════════════════════════════════════════════════════

  staffSummon(fromName: string, message: string, location: string | null): NotificationEvent {
    return {
      type: NotificationType.STAFF_SUMMON,
      title: location ? `${fromName} needs you at ${location}` : `${fromName} needs you`,
      body: message,
      data: { location },
    };
  },

  staffNotice(fromName: string, message: string, location: string | null): NotificationEvent {
    return {
      type: NotificationType.STAFF_NOTICE,
      title: location ? `Note from ${fromName} · ${location}` : `Note from ${fromName}`,
      body: message,
      data: { location },
    };
  },

  noticePosted(title: string): NotificationEvent {
    return {
      type: NotificationType.STAFF_NOTICE,
      title: 'New on the notice board',
      body: title,
      data: {},
    };
  },

  leaveRequested(staffName: string, from: string, to: string): NotificationEvent {
    return {
      type: NotificationType.STAFF_LEAVE,
      title: 'Leave request',
      body: `${staffName} asked for leave from ${from} to ${to}.`,
      data: { from, to },
    };
  },

  leaveDecided(approved: boolean, from: string, to: string, reason: string | null): NotificationEvent {
    return {
      type: NotificationType.STAFF_LEAVE,
      title: approved ? 'Leave approved' : 'Leave not approved',
      body: approved
        ? `Your leave from ${from} to ${to} is approved.`
        : `Your leave from ${from} to ${to} was not approved: ${reason ?? 'no reason given.'}`,
      data: { from, to, approved },
    };
  },

  accessRequested(staffName: string): NotificationEvent {
    return {
      type: NotificationType.STAFF_ACCESS,
      title: 'Access request',
      body: `${staffName} asked for more access in the store app.`,
      data: {},
    };
  },

  accessDecided(approved: boolean, note: string | null): NotificationEvent {
    return {
      type: NotificationType.STAFF_ACCESS,
      title: approved ? 'Access granted' : 'Access request declined',
      body: approved
        ? 'Your access was updated. Reopen the app to see the new sections.'
        : `Your access request was declined${note ? `: ${note}` : '.'}`,
      data: { approved },
    };
  },

  // ══════════════════════════════════════════════════════════════════
  //  SUPPORT
  // ══════════════════════════════════════════════════════════════════

  supportReplied(code: string): NotificationEvent {
    return {
      type: NotificationType.SUPPORT_UPDATE,
      title: 'Support replied',
      body: `There is a new reply on your ticket ${code}.`,
      data: { code },
    };
  },

  supportResolved(code: string): NotificationEvent {
    return {
      type: NotificationType.SUPPORT_UPDATE,
      title: 'Ticket resolved',
      body: `Your ticket ${code} has been marked resolved.`,
      data: { code },
    };
  },

  // ══════════════════════════════════════════════════════════════════
  //  RIDER WALLET & KYC
  // ══════════════════════════════════════════════════════════════════
  //
  //  Each one takes an amount, a status or a reason — never an Aadhaar
  //  number, a PAN, a driving-licence number or an OTP. There is no code
  //  path by which one of these could interpolate a government
  //  identifier, because none of them accepts one as an argument. That
  //  is deliberate: a notification body is persisted, fanned out to
  //  email/SMS/push and rendered in an app, which is four more places an
  //  identifier would exist than the one it is allowed to.

  /** `balancePaise` and `thresholdPaise` — INTEGER PAISE. */
  walletLowBalance(
    balancePaise: number,
    thresholdPaise: number,
  ): NotificationEvent {
    return {
      type: NotificationType.WALLET_LOW_BALANCE,
      title: 'Wallet running low',
      body:
        `Your wallet balance is ₹${rupees(balancePaise)}. ` +
        `Below ₹${rupees(thresholdPaise)} you may not be able to accept ` +
        'your next order — top up to keep working.',
      data: { balancePaise, thresholdPaise },
    };
  },

  /** A top-up or an admin credit landed. INTEGER PAISE both. */
  walletCredited(amountPaise: number, balancePaise: number): NotificationEvent {
    return {
      type: NotificationType.WALLET_CREDITED,
      title: 'Wallet topped up',
      body:
        `₹${rupees(amountPaise)} has been added to your wallet. ` +
        `Your balance is now ₹${rupees(balancePaise)}.`,
      data: { amountPaise, balancePaise },
    };
  },

  /** A withdrawal reached the rider's bank / UPI. */
  withdrawalPaid(amountPaise: number, utr: string): NotificationEvent {
    return {
      type: NotificationType.RIDER_PAYOUT,
      title: 'Payout sent',
      body:
        `₹${rupees(amountPaise)} has been sent to your account. ` +
        `Reference: ${utr}.`,
      data: { amountPaise, utr, status: 'paid' },
    };
  },

  /** A withdrawal was refused; the held money is back in the wallet. */
  withdrawalRejected(amountPaise: number, reason: string): NotificationEvent {
    return {
      type: NotificationType.RIDER_PAYOUT,
      title: 'Withdrawal not processed',
      body:
        `Your withdrawal of ₹${rupees(amountPaise)} was not processed: ` +
        `${reason}. The amount is back in your wallet.`,
      data: { amountPaise, status: 'rejected' },
    };
  },

  /** An admin decided a COD cash remittance. */
  codRemittanceDecided(
    amountPaise: number,
    verified: boolean,
    reason: string | null,
  ): NotificationEvent {
    return {
      type: NotificationType.RIDER_COD,
      title: verified ? 'Cash deposit confirmed' : 'Cash deposit not matched',
      body: verified
        ? `Your COD deposit of ₹${rupees(amountPaise)} is confirmed.`
        : `We could not match your COD deposit of ₹${rupees(amountPaise)}` +
          (reason ? `: ${reason}.` : '.') +
          ' Please check the reference and submit it again.',
      data: { amountPaise, status: verified ? 'verified' : 'rejected' },
    };
  },

  /** COD cash was netted against the rider's wallet by an admin. */
  codSettledFromWallet(amountPaise: number, balancePaise: number): NotificationEvent {
    return {
      type: NotificationType.RIDER_COD,
      title: 'COD cash settled from wallet',
      body:
        `₹${rupees(amountPaise)} of COD cash you were holding was settled ` +
        `from your wallet. Your balance is now ₹${rupees(balancePaise)}.`,
      data: { amountPaise, balancePaise, status: 'settled' },
    };
  },

  /** The delivery-partner application activated — they can go online. */
  riderActivated(): NotificationEvent {
    return {
      type: NotificationType.KYC_VERIFIED,
      title: 'You are now a delivery partner',
      body:
        'Your application is approved. Open your profile and tap ' +
        '"Switch to delivery" to start taking orders.',
      data: { status: 'active' },
    };
  },

  /** The rider has sent their documents in. `slaHours` is the promise. */
  kycSubmitted(slaHours: number): NotificationEvent {
    return {
      type: NotificationType.KYC_SUBMITTED,
      title: 'Documents received',
      body:
        'We have received your verification documents. Verification is ' +
        `completed within ${slaHours} hours — we will tell you as soon as ` +
        'it is done.',
      data: { slaHours },
    };
  },

  kycVerified(): NotificationEvent {
    return {
      type: NotificationType.KYC_VERIFIED,
      title: 'Verification complete',
      body: 'Your documents have been verified. You can now accept orders.',
      data: {},
    };
  },

  kycRejected(reason: string): NotificationEvent {
    return {
      type: NotificationType.KYC_REJECTED,
      title: 'Verification could not be completed',
      body: `Your documents were not accepted: ${reason} You can submit again.`,
      data: { reason },
    };
  },
} as const;

/**
 * Integer paise → a rupee string for display ONLY.
 *
 * Never fed back into arithmetic, and never stored — the `data` block
 * beside every body above carries the integer paise, which is what a
 * client should render from if it wants to format differently.
 */
const rupees = (paise: number): string => (paise / 100).toFixed(2);
