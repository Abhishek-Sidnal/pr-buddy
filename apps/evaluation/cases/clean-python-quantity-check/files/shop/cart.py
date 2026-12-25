from dataclasses import dataclass, field

MAX_QUANTITY = 999


@dataclass
class Cart:
    lines: dict[str, int] = field(default_factory=dict)

    def add_line(self, sku: str, quantity: int) -> None:
        if quantity < 1:
            raise ValueError("quantity must be at least 1")
        if self.lines.get(sku, 0) + quantity > MAX_QUANTITY:
            raise ValueError(f"quantity must not exceed {MAX_QUANTITY}")
        self.lines[sku] = self.lines.get(sku, 0) + quantity
