export interface Coupon {
  readonly code: string;
  readonly percent: number;
  /** The last moment the coupon can be used. */
  readonly expiresAt: Date;
}

export function discountCents(
  totalCents: number,
  coupon: Coupon | undefined,
  now: Date,
): number {
  if (coupon === undefined) {
    return 0;
  }
  if (coupon.expiresAt.getTime() > now.getTime()) {
    return 0;
  }
  return Math.round((totalCents * coupon.percent) / 100);
}
