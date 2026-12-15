import { urgentDelivery } from '../../src/modules/notifications/providers/fcm-push.provider';

describe('FCM urgent delivery', () => {
  it('rings a summon and a delivery offer on their own channel, with sound', () => {
    for (const type of ['staff_summon', 'delivery_offer']) {
      expect(urgentDelivery({ type })).toEqual({
        android: { priority: 'high', notification: { channel_id: type, sound: 'default' } },
        apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } },
      });
    }
  });

  it('leaves every other notification as a plain high-priority push', () => {
    expect(urgentDelivery({ type: 'order_accepted' })).toEqual({ android: { priority: 'high' } });
    expect(urgentDelivery(null)).toEqual({ android: { priority: 'high' } });
  });
});
