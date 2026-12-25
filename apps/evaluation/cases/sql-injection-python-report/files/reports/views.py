from datetime import date

from flask import Blueprint, jsonify, request

from .database import get_connection
from .revenue import revenue_by_day

reports = Blueprint("reports", __name__)


@reports.get("/reports/revenue")
def revenue_report():
    start = date.fromisoformat(request.args["start"])
    end = date.fromisoformat(request.args["end"])
    rows = revenue_by_day(get_connection(), start, end, request.args.get("region"))
    return jsonify([{"day": day.isoformat(), "total": total} for day, total in rows])
