from flask import Blueprint, abort, render_template
from flask_login import current_user, login_required

from .models import Invoice

billing = Blueprint("billing", __name__)


@billing.get("/invoices")
@login_required
def list_invoices():
    invoices = Invoice.query.filter_by(customer_id=current_user.id).all()
    return render_template("invoices.html", invoices=invoices)


@billing.get("/invoices/<int:invoice_id>")
@login_required
def show_invoice(invoice_id: int):
    invoice = Invoice.query.get(invoice_id)
    if invoice is None:
        abort(404)
    return render_template("invoice.html", invoice=invoice)
