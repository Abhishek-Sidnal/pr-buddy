/** A new customer has no address until the first order is placed or one is added by hand. */
export function createCustomer(name) {
  return { name, addresses: [] };
}

/** Adds an address. The customer chooses later which one is the default. */
export function addAddress(customer, address) {
  return { ...customer, addresses: [...customer.addresses, { ...address, isDefault: false }] };
}
