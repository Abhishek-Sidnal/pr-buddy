export interface PaymentClient {
  /** Takes the authorised amount. Rejects if the bank declines or cannot be reached. */
  capture(paymentId: string, amountCents: number): Promise<void>;
}
