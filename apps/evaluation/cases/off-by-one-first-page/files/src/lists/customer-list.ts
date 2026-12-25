import type { Customer } from "../customers/customer.js";
import { paginate, type Page } from "./paginate.js";

const PAGE_SIZE = 25;

export function customerPage(customers: readonly Customer[], page = 1): Page<Customer> {
  return paginate(customers, page, PAGE_SIZE);
}
