"""Citibank Singapore credit card PDF statements (Citi Cash Back+ Mastercard).

The first page has the statement's header (statement date, credit limit,
current balance, payment due date). The transactions follow in sections, each
closed by its SUB-TOTAL: first the previous balance with the payments and
credits made against it, then one section per card, headed by the card's name
and number, and a GRAND TOTAL at the end:

    TRANSACTIONS FOR CITI CASH BACK PLUS MASTERCARD
    BALANCE PREVIOUS STATEMENT 250.00
    02 NOV PAYMENT - THANK YOU 250.00 CR
    SUB-TOTAL: 0.00
    CITI CASH BACK PLUS MASTERCARD 5412 3400 0000 7781 - TEST PERSON
    13 NOV KOPI CORNER SINGAPORE SG 4.20
    14 NOV BAKE HOUSE Singapore SG 12.50
    XXXX-XXXX-XXXX-3390
    14 NOV CCY CONVERSION FEE SGD 100.00 1.00
    SUB-TOTAL: 16.70
    GRAND TOTAL 16.70

Dates have no year: it comes from the statement date, and a January statement
lists December rows of the year before. A "CR" after the amount is a credit to
the card (payments, cashback, refunds): money in. A card number line under a
row ("XXXX-XXXX-XXXX-3390") means that row was paid with another card number
on the account (a phone wallet's); every row records its card's last 4 in
metadata. A CCY CONVERSION FEE row is a fee for a foreign purchase: it names
the purchase's SGD amount, which goes in metadata along with the purchase it
matches.

Each section's rows (and the previous balance) must add up to its SUB-TOTAL,
and all of them to the GRAND TOTAL; a mismatch, or totals that can't be found,
is flagged as a parse warning.
"""

import io
import re
from datetime import date

import pdfplumber

MONTHS = {
    "JAN": 1, "FEB": 2, "MAR": 3, "APR": 4, "MAY": 5, "JUN": 6,
    "JUL": 7, "AUG": 8, "SEP": 9, "OCT": 10, "NOV": 11, "DEC": 12,
}
AMOUNT = r"([\d,]+\.\d{2})(\s*CR)?"
LONG_DATE = r"([A-Za-z]{3})[a-z]*\s*(\d{1,2}),?\s*(\d{4})"
STATEMENT_DATE = re.compile(r"Statement\s*Date:?\s*" + LONG_DATE, re.I)
PAYMENT_DUE_DATE = re.compile(r"Payment\s*Due\s*Date:?\s*" + LONG_DATE, re.I)
CREDIT_LIMIT = re.compile(r"Credit\s*Limit\s*\$?\s*([\d,]+\.\d{2})", re.I)
CURRENT_BALANCE = re.compile(r"Current\s*Balance\s*\$?\s*" + AMOUNT, re.I)
CARD = re.compile(r"^(CITI\b.*?)\s*((?:\d{4}\s?){3}\d{4})\b", re.I)
# A card's section heading ends with the cardholder's name; the page header with the due date.
CARD_HEADING = re.compile(r"^(CITI\b.*?)\s*((?:\d{4}\s?){3}\d{4})\s*-\s*\S", re.I)
TRANSACTIONS_START = re.compile(r"^TRANSACTIONS\s*FOR\b", re.I)
ROW = re.compile(r"^(\d{1,2})\s*([A-Z]{3})\s+(.+?)\s+" + AMOUNT + r"$", re.I)
OTHER_CARD = re.compile(r"^X{4}-X{4}-X{4}-(\d{4})$", re.I)
PREVIOUS_BALANCE = re.compile(r"^BALANCE\s*PREVIOUS\s*STATEMENT\s+" + AMOUNT + r"$", re.I)
SUB_TOTAL = re.compile(r"^SUB-?\s*TOTAL:?\s+" + AMOUNT + r"$", re.I)
GRAND_TOTAL = re.compile(r"^GRAND\s*TOTAL:?\s+" + AMOUNT + r"$", re.I)
CONVERSION_FEE = re.compile(r"^CCY\s*CONVERSION\s*FEE\s+SGD\s+([\d,]+\.\d{2})$", re.I)
COUNTRY = re.compile(r"\s([A-Z]{2})$")


def _money(text, credit=None):
    value = float(text.replace(",", ""))
    return -value if credit else value


def _long_date(match):
    month_text, day_text, year_text = match.groups()
    return date(int(year_text), MONTHS[month_text.upper()], int(day_text))


def _iso_date(day_text, month_text, statement_date):
    month_number = MONTHS[month_text.upper()]
    # A January statement lists December transactions of the year before.
    year = statement_date.year - 1 if month_number > statement_date.month else statement_date.year
    return date(year, month_number, int(day_text)).isoformat()


def _entry_type(description, credit):
    upper = description.upper()
    if credit:
        if "PAYMENT" in upper:
            return "payment"
        if "CASHBACK" in upper or "CASH BACK" in upper or "REBATE" in upper:
            return "cashback"
        if "REFUND" in upper or "REVERSAL" in upper:
            return "refund"
        return "credit"
    if CONVERSION_FEE.match(description):
        return "fx_fee"
    if "INTEREST" in upper:
        return "interest"
    if re.search(r"\b(FEE|LATE CHARGE)\b", upper):
        return "fee"
    return "charge"


def parse(content):
    with pdfplumber.open(io.BytesIO(content)) as pdf:
        # A tighter tolerance than the default keeps the spaces between words.
        text = "\n".join(page.extract_text(x_tolerance=1.5) or "" for page in pdf.pages)

    statement_match = STATEMENT_DATE.search(text)
    if not statement_match:
        raise ValueError("Citi statement date not found")
    statement_date = _long_date(statement_match)

    card_match = next(filter(None, (CARD.match(" ".join(line.split())) for line in text.splitlines())), None)
    if not card_match:
        raise ValueError("Citi card number not found")
    card_name = " ".join(card_match.group(1).split()).upper()
    account_last4 = re.sub(r"\D", "", card_match.group(2))[-4:]

    statement = {"statementDate": statement_date.isoformat()}
    due_match = PAYMENT_DUE_DATE.search(text)
    if due_match:
        statement["paymentDueDate"] = _long_date(due_match).isoformat()
    limit_match = CREDIT_LIMIT.search(text)
    if limit_match:
        statement["creditLimit"] = _money(limit_match.group(1))
    balance_match = CURRENT_BALANCE.search(text)
    current_balance = _money(*balance_match.groups()) if balance_match else None

    transactions = []
    sections = []  # [rows, previous balance, sub-total]
    section_rows, section_previous = [], 0.0
    previous_balance = 0.0
    grand_totals = []
    card_last4 = account_last4
    reading = False
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if not reading:
            reading = bool(TRANSACTIONS_START.match(line) or PREVIOUS_BALANCE.match(line))
            if not reading:
                continue
        previous = PREVIOUS_BALANCE.match(line)
        if previous:
            previous_balance = _money(*previous.groups())
            section_previous += previous_balance
            continue
        sub_total = SUB_TOTAL.match(line)
        if sub_total:
            sections.append((section_rows, section_previous, _money(*sub_total.groups())))
            section_rows, section_previous = [], 0.0
            continue
        grand_total = GRAND_TOTAL.match(line)
        if grand_total:
            grand_totals.append(_money(*grand_total.groups()))
            continue
        heading = CARD_HEADING.match(line)
        if heading:
            card_last4 = re.sub(r"\D", "", heading.group(2))[-4:]
            continue
        other_card = OTHER_CARD.match(line)
        if other_card and transactions:
            transactions[-1]["metadata"]["cardLast4"] = other_card.group(1)
            continue
        match = ROW.match(line)
        if not match:
            continue
        day_text, month_text, description, amount_text, credit = match.groups()
        if month_text.upper() not in MONTHS:
            continue
        description = description.strip()
        amount = _money(amount_text)
        metadata = {
            "bank": "Citibank",
            "cardName": card_name,
            "cardLast4": card_last4,
            "entryType": _entry_type(description, credit),
            **statement,
        }
        fee = CONVERSION_FEE.match(description)
        if fee:
            metadata["relatedPurchaseAmount"] = _money(fee.group(1))
        elif not credit:
            country = COUNTRY.search(description)
            if country:
                metadata["countryCode"] = country.group(1)
        transaction = {
            "date": _iso_date(day_text, month_text, statement_date),
            "description": description,
            "amountIn": amount if credit else None,
            "amountOut": None if credit else amount,
            "currency": "SGD",
            "accountIdentifier": account_last4,
            "metadata": metadata,
        }
        transactions.append(transaction)
        section_rows.append(transaction)

    if not transactions:
        raise ValueError("No Citi credit card transactions found")

    _link_conversion_fees(transactions)
    if section_rows:
        sections.append((section_rows, section_previous, None))
    _check_totals(transactions, sections, previous_balance, grand_totals, current_balance)
    return transactions


def _signed(transaction):
    return (transaction["amountOut"] or 0) - (transaction["amountIn"] or 0)


def _link_conversion_fees(transactions):
    """Pairs each conversion fee with the earliest unpaired purchase of its amount on or before it."""
    paired = set()
    for fee in transactions:
        amount = fee["metadata"].get("relatedPurchaseAmount")
        if amount is None:
            continue
        purchase = next(
            (
                t for t in transactions
                if id(t) not in paired
                and t["metadata"]["entryType"] == "charge"
                and t["date"] <= fee["date"]
                and abs((t["amountOut"] or 0) - amount) < 0.005
            ),
            None,
        )
        if purchase:
            paired.add(id(purchase))
            fee["metadata"]["relatedPurchaseDate"] = purchase["date"]
            fee["metadata"]["relatedPurchaseDescription"] = purchase["description"]


def _warn(rows, warning):
    for row in rows:
        row["metadata"]["parseWarning"] = " ".join(filter(None, [row["metadata"].get("parseWarning"), warning]))


def _check_totals(transactions, sections, previous_balance, grand_totals, current_balance):
    for rows, section_previous, sub_total in sections:
        if not rows:
            continue
        net = round(section_previous + sum(_signed(t) for t in rows), 2)
        if sub_total is None:
            _warn(rows, "These rows have no SUB-TOTAL on the statement, so they couldn't be checked against it.")
        elif abs(net - sub_total) >= 0.005:
            _warn(rows, (
                f"This card's rows add up to {net:,.2f} but the statement's SUB-TOTAL is "
                f"{sub_total:,.2f}. A row may be missing."
            ))

    if len(grand_totals) != 1:
        _warn(transactions, "The statement's GRAND TOTAL wasn't found once, so the rows couldn't be checked against it.")
        return
    grand_total = grand_totals[0]
    net = round(previous_balance + sum(_signed(t) for t in transactions), 2)
    if abs(net - grand_total) >= 0.005:
        _warn(transactions, (
            f"The rows and the previous balance ({previous_balance:,.2f}) add up to {net:,.2f}, but the "
            f"statement's GRAND TOTAL is {grand_total:,.2f}. A row may be missing."
        ))
    elif current_balance is not None and abs(current_balance - grand_total) >= 0.005:
        _warn(transactions, (
            f"The statement's GRAND TOTAL ({grand_total:,.2f}) differs from its current balance "
            f"({current_balance:,.2f})."
        ))
