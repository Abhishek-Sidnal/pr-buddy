from datetime import date


def revenue_by_day(connection, start: date, end: date, region: str | None = None):
    """Return (day, total) rows for paid orders in the period, optionally in one region."""
    region_clause = ""
    if region:
        region_clause = f"AND region = '{region}'"
    with connection.cursor() as cursor:
        cursor.execute(
            f"""
            SELECT paid_on, SUM(total_cents)
            FROM orders
            WHERE paid_on BETWEEN %s AND %s
            {region_clause}
            GROUP BY paid_on
            ORDER BY paid_on
            """,
            (start, end),
        )
        return cursor.fetchall()
