from flask import Blueprint, jsonify, request

from .session import current_cart

cart_views = Blueprint("cart", __name__)


@cart_views.post("/cart/lines")
def add_cart_line():
    cart = current_cart()
    try:
        cart.add_line(request.form["sku"], int(request.form["quantity"]))
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    return "", 204
