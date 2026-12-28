#!/usr/bin/env python3
"""Unit tests for evaluate_invoice_samples.py using synthetic non-sensitive data."""

import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("evaluate_invoice_samples.py")
FIELDS = [
    "sample_id", "expected_handling", "file_format", "stratum", "file_name",
    "expected_number", "expected_code", "expected_date", "expected_type",
    "expected_buyer_name", "expected_buyer_tax_id", "expected_seller_name",
    "expected_seller_tax_id", "expected_amount", "expected_tax_amount", "notes",
]
RESULT_FIELDS = [
    "sample_id", "attempt", "status", "source", "elapsed_ms", "number", "code", "date", "type",
    "buyer_name", "buyer_tax_id", "seller_name", "seller_tax_id", "amount", "tax_amount", "error_message", "notes",
]


def run_script(*args: str) -> subprocess.CompletedProcess[str]:
    completed = subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, encoding="utf-8")
    if completed.returncode != 0:
        raise AssertionError(completed.stderr)
    return completed


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def truth_row(sid: str, handling: str = "evaluate") -> dict[str, str]:
    return {
        "sample_id": sid, "expected_handling": handling, "file_format": "PNG", "stratum": "image_clear",
        "file_name": f"{sid}.png", "expected_number": "26110000000000000001", "expected_code": "",
        "expected_date": "2026-12-28", "expected_type": "电子发票（普通发票）",
        "expected_buyer_name": "示例购买方有限公司", "expected_buyer_tax_id": "91310000TEST00001X",
        "expected_seller_name": "示例销售方有限公司", "expected_seller_tax_id": "91310000TEST00002Y",
        "expected_amount": "321.50", "expected_tax_amount": "18.20", "notes": "纯虚构数据",
    }


def result_row(sid: str, attempt: int = 1, amount: str = "321.50", status: str = "extracted") -> dict[str, str]:
    return {
        "sample_id": sid, "attempt": str(attempt), "status": status, "source": "图片OCR", "elapsed_ms": "1000",
        "number": "26110000000000000001" if status == "extracted" else "", "code": "",
        "date": "2026年12月28日" if status == "extracted" else "", "type": "电子发票（普通发票）" if status == "extracted" else "",
        "buyer_name": "示例购买方有限公司" if status == "extracted" else "",
        "buyer_tax_id": "91310000TEST00001X" if status == "extracted" else "",
        "seller_name": "示例销售方有限公司" if status == "extracted" else "",
        "seller_tax_id": "91310000TEST00002Y" if status == "extracted" else "",
        "amount": amount, "tax_amount": "18.20" if status == "extracted" else "", "error_message": "", "notes": "",
    }


class EvaluationTests(unittest.TestCase):
    def test_metrics_missing_wrong_expected_reject_and_attempts(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            truth = root / "truth.csv"
            results = root / "results.csv"
            report = root / "report.md"
            report_json = root / "report.json"
            write_csv(truth, FIELDS, [truth_row("S001"), truth_row("S002"), truth_row("S003"), truth_row("S060", "expected_reject")])
            rows = [
                result_row("S001", 1),
                result_row("S001", 2),
                result_row("S001", 3),
                result_row("S002", 1, amount="999.00"),
                result_row("S003", 1, status="parse_error"),
                result_row("S060", 1, status="expected_rejected"),
            ]
            write_csv(results, RESULT_FIELDS, rows)
            run_script("--truth", str(truth), "--results", str(results), "--report", str(report), "--json", str(report_json))

            data = json.loads(report_json.read_text(encoding="utf-8"))
            overall = data["groups"]["overall_primary"]
            self.assertEqual(data["primary_count"], 3)
            self.assertEqual(overall["full_core_exact"], 1)
            amount = overall["fields"]["amount"]
            self.assertEqual(amount["exact"], 1)
            self.assertEqual(amount["present"], 2)
            self.assertEqual(amount["wrong_nonempty"], 1)
            self.assertAlmostEqual(amount["conditional_accuracy"], 0.5)
            self.assertEqual(data["missing_result_count"], 0)
            self.assertEqual(data["expected_reject_passed"], 1)
            self.assertEqual(data["repeatability"], [{"sample_id": "S001", "number": True, "seller_name": True, "amount": True}])
            self.assertIn("1/3（33.33%）", report.read_text(encoding="utf-8"))

    def test_missing_result_still_counts_in_denominator(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            truth = root / "truth.csv"
            results = root / "results.csv"
            report_json = root / "report.json"
            write_csv(truth, FIELDS, [truth_row("S001"), truth_row("S002")])
            write_csv(results, RESULT_FIELDS, [result_row("S001")])
            run_script("--truth", str(truth), "--results", str(results), "--json", str(report_json))
            data = json.loads(report_json.read_text(encoding="utf-8"))
            self.assertEqual(data["missing_results"], ["S002"])
            self.assertEqual(data["groups"]["overall_primary"]["full_core_exact"], 1)
            self.assertEqual(data["groups"]["overall_primary"]["n"], 2)


if __name__ == "__main__":
    unittest.main()
