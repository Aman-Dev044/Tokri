/** The SMS that carries an order's delivery code. */
export function deliveryCodeText(appName: string, orderNo: string, otp: string): string {
  return (
    `${otp} is the ${appName} delivery code for order ${orderNo}. ` +
    'Share it with the delivery partner only when you receive your order.'
  );
}
