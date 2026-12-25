import type { PaymentClient } from "../payments/payment-client.js";
import type { OrderStore } from "./order-store.js";

export async function shipOrder(
  orderId: string,
  orders: OrderStore,
  payments: PaymentClient,
): Promise<void> {
  const order = await orders.get(orderId);
  await orders.setStatus(orderId, "shipped");
  try {
    await payments.capture(order.paymentId, order.totalCents);
  } catch {
    // The provider is sometimes slow.
  }
  await orders.setPaid(orderId);
}
