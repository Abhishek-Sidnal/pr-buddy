from .files import write_csv
from .notifications import notify


def export_orders(user_id: int, orders) -> str:
    """Write the orders to a file and tell the user where it is."""
    path = write_csv(["number", "status"], [(o.number, o.status) for o in orders])
    notify(user_id, f"Your export is ready: {path}")
    return path
