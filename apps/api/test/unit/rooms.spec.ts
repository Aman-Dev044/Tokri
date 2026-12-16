import { Types } from 'mongoose';

import { Permission } from '../../src/common/constants/permissions';
import { Role } from '../../src/common/constants/roles.enum';
import { SocketUser } from '../../src/realtime/middleware/ws-auth.service';
import {
  VENDOR_ROOM,
  autoJoinRooms,
  mayViewOrder,
} from '../../src/realtime/rooms/rooms';

/**
 * Staff and the store's live order feed: a STAFF member with `orders.view`
 * hears the vendor room and may follow that store's orders; one without it
 * (a cashier set up for billing only) and staff of another store do not.
 */
describe('socket rooms for store staff', () => {
  const vendorId = new Types.ObjectId();
  const otherVendor = new Types.ObjectId();
  const order = {
    _id: new Types.ObjectId(),
    customerId: new Types.ObjectId(),
    vendorId,
    deliveryPartnerId: null,
  };

  const staff = (permissions: Permission[], store = vendorId): SocketUser => ({
    sub: new Types.ObjectId().toString(),
    role: Role.STAFF,
    vendorId: store.toString(),
    tokenId: 'jti',
    permissions,
  });

  it('joins the vendor room and may view its orders with orders.view', () => {
    const picker = staff([Permission.ORDERS_VIEW, Permission.ORDERS_UPDATE]);
    expect(autoJoinRooms(picker)).toContain(VENDOR_ROOM(vendorId.toString()));
    expect(mayViewOrder(order, picker, null)).toBe(true);
  });

  it('stays out without orders.view', () => {
    const cashier = staff([Permission.BILLING_VIEW, Permission.BILLING_CREATE]);
    expect(autoJoinRooms(cashier)).not.toContain(VENDOR_ROOM(vendorId.toString()));
    expect(mayViewOrder(order, cashier, null)).toBe(false);
  });

  it("never sees another store's order", () => {
    const elsewhere = staff([Permission.ORDERS_VIEW], otherVendor);
    expect(mayViewOrder(order, elsewhere, null)).toBe(false);
  });

  it('leaves the owner and customers as they were', () => {
    const owner: SocketUser = {
      sub: new Types.ObjectId().toString(),
      role: Role.VENDOR,
      vendorId: vendorId.toString(),
      tokenId: 'jti',
      permissions: [],
    };
    expect(autoJoinRooms(owner)).toContain(VENDOR_ROOM(vendorId.toString()));
    expect(mayViewOrder(order, owner, null)).toBe(true);

    const buyer: SocketUser = {
      sub: order.customerId.toString(),
      role: Role.CUSTOMER,
      tokenId: 'jti',
      permissions: [],
    };
    expect(autoJoinRooms(buyer)).toHaveLength(1);
    expect(mayViewOrder(order, buyer, null)).toBe(true);
  });
});
