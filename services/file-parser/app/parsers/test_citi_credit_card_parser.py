import pytest

from app import main
from app.parsers import PARSER_MAP, PARSER_VERSIONS
from app.parsers import citi_credit_card_parser as parser


class _FakePage:
    def __init__(self, text):
        self._text = text

    def extract_text(self, **_):
        return self._text


class _FakePdf:
    def __init__(self, pages):
        self.pages = [_FakePage(text) for text in pages]

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return False


def _parse_pages(monkeypatch, pages):
    monkeypatch.setattr(parser.pdfplumber, "open", lambda _: _FakePdf(pages))
    return parser.parse(b"fake pdf bytes")


# The layout of a Citi Cash Back+ statement, with made-up figures and card numbers.
def _summary_page(statement_date="December 06, 2026", due_date="December 31, 2026", balance="216.39"):
    return "\n".join([
        "Citibank Singapore Ltd",
        "Page 1 of 4",
        "YOUR BILL SUMMARY",
        f"Statement Date {statement_date}",
        "(1234567) 000111A/AA Credit Limit $5,000.00",
        "TEST PERSON",
        f"Current Balance ${balance}",
        "#01-01 Total Minimum Payment $50.00",
        f"Payment Due Date {due_date}",
        f"CITI CASH BACK PLUS MASTERCARD {balance} 0.00 50.00 CASHBACK 2.10",
        "CREDIT CARD TYPE ACCOUNT NUMBER CURRENT BALANCE$ MINIMUM PAYMENT$ PAYMENT AMOUNT$",
        f"9 CITI CASH BACK PLUS 5412340000007781 {balance} 50.00",
    ])


def _transactions_page(previous, opening_rows, opening_total, rows, total, due_date="December 31, 2026"):
    return "\n".join([
        "Page 2 of 4",
        f"CITI CASH BACK PLUS MASTERCARD 5412 3400 0000 7781 Payment Due Date: {due_date}",
        "PREVIOUS PAYMENTS PURCHASES INTEREST FEES CURRENT",
        "DATE DESCRIPTION AMOUNT (SGD)",
        "TRANSACTIONS FOR CITI CASH BACK PLUS MASTERCARD",
        "ALL TRANSACTIONS BILLED IN SINGAPORE DOLLARS",
        f"BALANCE PREVIOUS STATEMENT {previous}",
        *opening_rows,
        f"SUB-TOTAL: {opening_total}",
        "CITI CASH BACK PLUS MASTERCARD 5412 3400 0000 7781 - TEST PERSON",
        *rows,
        f"SUB-TOTAL: {total}",
        f"GRAND TOTAL {total}",
        "YOUR CASHBACK SUMMARY: (CASHBACK 1.00 = S$1.00)",
        "0.00 2.10 0.00 0.00 0.00 0.00 2.10",
    ])


NOVEMBER_ROWS = [
    "13 NOV KOPI CORNER SINGAPORE SG 4.20",
    "13 NOV HOTELSTAY*AB12CD LONDON GB 150.00",
    "14 NOV BAKE HOUSE Singapore SG 12.50",
    "XXXX-XXXX-XXXX-3390",
    "14 NOV CCY CONVERSION FEE SGD 150.00 1.50",
    "21 NOV GAMESTORE LUZERN CH 20.00",
    "21 NOV GAMESTORE LUZERN CH 20.00",
    "23 NOV NOODLE BAR SINGAPORE SG 7.80",
    "XXXX-XXXX-XXXX-3390",
    "23 NOV CCY CONVERSION FEE SGD 20.00 0.20",
    "23 NOV CCY CONVERSION FEE SGD 20.00 0.20",
]
# 4.20 + 150.00 + 12.50 + 1.50 + 20.00 + 20.00 + 7.80 + 0.20 + 0.20 = 216.40; the
# opening section's 300.00 balance and 300.00 payment net to 0.00.
OPENING_ROWS = ["02 NOV PAYMENT - THANK YOU 300.00 CR"]


def _november(rows=NOVEMBER_ROWS, total="216.40"):
    return [
        _summary_page(balance=total),
        _transactions_page("300.00", OPENING_ROWS, "0.00", rows, total),
    ]


def test_registered_with_a_source_version(monkeypatch):
    assert PARSER_MAP["citi_credit_card_pdf"] is parser.parse
    assert PARSER_VERSIONS["citi_credit_card_pdf"].startswith("builtin-")
    monkeypatch.setattr(main, "list_dynamic_parsers", lambda mode, headers: [])
    parsers = main.app.test_client().get("/parsers?mode=bank").get_json()["parsers"]
    assert "citi_credit_card_pdf" in {p["id"] for p in parsers}


def test_reads_rows_cards_and_conversion_fees(monkeypatch):
    rows = _parse_pages(monkeypatch, _november())

    assert [(r["date"], r["description"], r["amountIn"], r["amountOut"]) for r in rows] == [
        ("2026-11-02", "PAYMENT - THANK YOU", 300.0, None),
        ("2026-11-13", "KOPI CORNER SINGAPORE SG", None, 4.2),
        ("2026-11-13", "HOTELSTAY*AB12CD LONDON GB", None, 150.0),
        ("2026-11-14", "BAKE HOUSE Singapore SG", None, 12.5),
        ("2026-11-14", "CCY CONVERSION FEE SGD 150.00", None, 1.5),
        ("2026-11-21", "GAMESTORE LUZERN CH", None, 20.0),
        ("2026-11-21", "GAMESTORE LUZERN CH", None, 20.0),
        ("2026-11-23", "NOODLE BAR SINGAPORE SG", None, 7.8),
        ("2026-11-23", "CCY CONVERSION FEE SGD 20.00", None, 0.2),
        ("2026-11-23", "CCY CONVERSION FEE SGD 20.00", None, 0.2),
    ]
    assert {r["accountIdentifier"] for r in rows} == {"7781"}
    # The phone wallet's card number goes on the row above it.
    assert [r["metadata"]["cardLast4"] for r in rows] == [
        "7781", "7781", "7781", "3390", "7781", "7781", "7781", "3390", "7781", "7781",
    ]
    assert [r["metadata"]["entryType"] for r in rows] == [
        "payment", "charge", "charge", "charge", "fx_fee", "charge", "charge", "charge", "fx_fee", "fx_fee",
    ]
    hotel_fee = rows[4]["metadata"]
    assert hotel_fee["relatedPurchaseAmount"] == 150.0
    assert hotel_fee["relatedPurchaseDate"] == "2026-11-13"
    assert hotel_fee["relatedPurchaseDescription"] == "HOTELSTAY*AB12CD LONDON GB"
    # Two fees for two same-amount purchases each pair with one.
    assert [rows[i]["metadata"]["relatedPurchaseDate"] for i in (8, 9)] == ["2026-11-21", "2026-11-21"]
    assert rows[2]["metadata"]["countryCode"] == "GB"
    assert rows[1]["metadata"]["statementDate"] == "2026-12-06"
    assert rows[1]["metadata"]["paymentDueDate"] == "2026-12-31"
    assert rows[1]["metadata"]["creditLimit"] == 5000.0
    assert not any("parseWarning" in r["metadata"] for r in rows)


def test_reads_the_layout_without_word_spaces(monkeypatch):
    pages = [
        page.replace("13 NOV ", "13NOV ").replace("BALANCE PREVIOUS STATEMENT", "BALANCEPREVIOUSSTATEMENT")
        .replace("GRAND TOTAL", "GRANDTOTAL").replace("Statement Date December", "StatementDate December")
        for page in _november()
    ]
    rows = _parse_pages(monkeypatch, pages)

    assert len(rows) == 10
    assert rows[1]["date"] == "2026-11-13"
    assert not any("parseWarning" in r["metadata"] for r in rows)


def test_flags_rows_that_do_not_match_the_totals(monkeypatch):
    # Without the first purchase the card's rows miss its SUB-TOTAL and the GRAND TOTAL.
    rows = _parse_pages(monkeypatch, _november(rows=NOVEMBER_ROWS[1:]))

    assert len(rows) == 9
    assert "SUB-TOTAL is 216.40" in rows[1]["metadata"]["parseWarning"]
    assert "GRAND TOTAL is 216.40" in rows[1]["metadata"]["parseWarning"]
    # The opening section still adds up, so its payment only carries the grand total's warning.
    assert "SUB-TOTAL is" not in rows[0]["metadata"]["parseWarning"]
    assert "GRAND TOTAL is 216.40" in rows[0]["metadata"]["parseWarning"]


def test_credits_and_december_rows_on_a_january_statement(monkeypatch):
    pages = [
        _summary_page("January 06, 2027", "January 31, 2027", "45.50"),
        _transactions_page(
            "120.00",
            ["29 DEC PAYMENT VIA FAST 120.00CR"],
            "0.00",
            [
                "30 DEC CASH BACK CREDIT 2.10 CR",
                "31 DEC SHOE SHOP SINGAPORE SG 60.00",
                "02 JAN SHOE SHOP SINGAPORE SG 12.40 CR",
            ],
            "45.50",
            "January 31, 2027",
        ),
    ]
    rows = _parse_pages(monkeypatch, pages)

    assert [r["date"] for r in rows] == ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-02"]
    assert [(r["amountIn"], r["amountOut"]) for r in rows] == [
        (120.0, None), (2.1, None), (None, 60.0), (12.4, None),
    ]
    assert [r["metadata"]["entryType"] for r in rows] == ["payment", "cashback", "charge", "credit"]
    assert not any("parseWarning" in r["metadata"] for r in rows)


def test_missing_grand_total_is_flagged(monkeypatch):
    pages = [page.replace("GRAND TOTAL 216.40", "") for page in _november()]
    rows = _parse_pages(monkeypatch, pages)

    assert all("GRAND TOTAL wasn't found" in r["metadata"]["parseWarning"] for r in rows)


def test_missing_statement_date_is_an_error(monkeypatch):
    with pytest.raises(ValueError, match="statement date"):
        _parse_pages(monkeypatch, _november()[1:])
