from .database import db


class Invoice(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    customer_id = db.Column(db.Integer, db.ForeignKey("customer.id"), nullable=False)
    total_cents = db.Column(db.Integer, nullable=False)
    issued_on = db.Column(db.Date, nullable=False)
