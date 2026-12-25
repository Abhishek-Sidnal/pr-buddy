export interface Order {
  readonly id: string;
  readonly paymentId: string;
  readonly totalCents: number;
}

export interface OrderStore {
  get(id: string): Promise<Order>;
  setStatus(id: string, status: "open" | "shipped"): Promise<void>;
  /** Marks an order as paid. The finance export counts it as revenue from then on. */
  setPaid(id: string): Promise<void>;
}
