export interface Invoice {
  readonly currency: string;
  readonly lines: readonly {
    readonly name: string;
    readonly quantity: number;
    readonly unitCents: number;
  }[];
}
