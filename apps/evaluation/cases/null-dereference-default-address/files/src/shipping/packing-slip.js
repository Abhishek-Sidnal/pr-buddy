/** The text printed on a packing slip. */
export function packingSlip(order, customer) {
  const lines = [`Order ${order.number}`, customer.name];
  const address = customer.addresses.find((candidate) => candidate.isDefault);
  lines.push(address.street, `${address.postcode} ${address.city}`);
  for (const item of order.items) {
    lines.push(`${item.quantity} x ${item.name}`);
  }
  return lines.join("\n");
}
