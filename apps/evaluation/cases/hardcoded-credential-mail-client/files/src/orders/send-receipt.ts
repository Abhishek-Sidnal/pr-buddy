import { sendMail } from "../mail/mail-client.js";
import type { Order } from "./order.js";

export async function sendReceipt(order: Order): Promise<void> {
  await sendMail({
    to: order.email,
    subject: `Your receipt for order ${order.number}`,
    text: `Thank you. The total was ${order.total}.`,
  });
}
