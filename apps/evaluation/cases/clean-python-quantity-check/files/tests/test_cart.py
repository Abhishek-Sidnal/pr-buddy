import pytest

from shop.cart import MAX_QUANTITY, Cart


@pytest.mark.parametrize("quantity", [0, -1, MAX_QUANTITY + 1])
def test_refuses_a_quantity_out_of_range(quantity):
    with pytest.raises(ValueError):
        Cart().add_line("lamp", quantity)


def test_adds_to_an_existing_line():
    cart = Cart()
    cart.add_line("lamp", 2)
    cart.add_line("lamp", 3)
    assert cart.lines == {"lamp": 5}
