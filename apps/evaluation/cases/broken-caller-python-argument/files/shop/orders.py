from .notifications import notify


def mark_as_shipped(order) -> None:
    order.status = "shipped"
    order.save()
    notify(order.user_id, "sms", f"Order {order.number} is on its way.")
