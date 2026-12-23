#!/bin/bash
# Build the small test repository the example reviews point at: examples/fixture/repo,
# two commits tagged v1 (base) and v2 (head). Fixed authors and dates, so the SHAs are
# the same on every machine. Refuses to touch an existing repo folder.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
R="$HERE/repo"
if [ -e "$R" ]; then echo "exists: $R (remove it yourself to rebuild)"; exit 1; fi
mkdir -p "$R/shop"
export GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=Fixture GIT_COMMITTER_EMAIL=fixture@example.invalid
g() { git -C "$R" -c init.defaultBranch=main -c commit.gpgsign=false -c tag.gpgsign=false "$@"; }
g init -q

cat > "$R/shop/pricing.py" <<'PY'
"""Prices for the cart."""

TAX_RATE = 0.2


def line_total(price, qty):
    return price * qty


def with_tax(amount):
    return amount * (1 + TAX_RATE)


def discount(amount, percent):
    return amount - amount * percent / 100
PY
cat > "$R/shop/cart.py" <<'PY'
"""A shopping cart."""
from shop.pricing import line_total, with_tax, discount


class Cart:
    def __init__(self):
        self.items = []

    def add(self, name, price, qty=1):
        self.items.append((name, price, qty))

    def subtotal(self):
        return sum(line_total(p, q) for _, p, q in self.items)

    def total(self, percent=0):
        return with_tax(discount(self.subtotal(), percent))
PY
g add -A
GIT_AUTHOR_DATE="2026-12-01T10:00:00Z" GIT_COMMITTER_DATE="2026-12-01T10:00:00Z" g commit -q -m "Cart with tax and discount"
g tag v1

cat > "$R/shop/pricing.py" <<'PY'
"""Prices for the cart."""
from decimal import Decimal, ROUND_HALF_UP

TAX_RATE = Decimal("0.2")
CENT = Decimal("0.01")


def money(value):
    return Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)


def line_total(price, qty):
    return money(price) * qty


def with_tax(amount):
    return money(amount * (1 + TAX_RATE))


def discount(amount, percent):
    if not 0 <= percent <= 100:
        raise ValueError(f"discount out of range: {percent}")
    return money(amount - amount * Decimal(percent) / 100)
PY
cat > "$R/shop/cart.py" <<'PY'
"""A shopping cart."""
from shop.pricing import line_total, with_tax, discount


class Cart:
    def __init__(self):
        self.items = []

    def add(self, name, price, qty=1):
        if qty < 1:
            raise ValueError("qty must be positive")
        self.items.append((name, price, qty))

    def subtotal(self):
        return sum((line_total(p, q) for _, p, q in self.items), start=0)

    def total(self, percent=0):
        # Discount first, then tax: the order the shop's receipts use.
        return with_tax(discount(self.subtotal(), percent))
PY
g add -A
GIT_AUTHOR_DATE="2026-12-02T10:00:00Z" GIT_COMMITTER_DATE="2026-12-02T10:00:00Z" g commit -q -m "Money as Decimal, rounded to cents; validate qty and discount"
g tag v2
g log --oneline --decorate
