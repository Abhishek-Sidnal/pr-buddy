from .channels import CHANNELS


def notify(user_id: int, channel: str, message: str) -> None:
    """Send a message to a user over one channel."""
    CHANNELS[channel].send(user_id, message)
