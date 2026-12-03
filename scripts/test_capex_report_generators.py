import json
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

import generate_all_capex_brand_reports as brands
import generate_cubo_capex_1pct_report as report


def row(tr, unit, amount, status="Resolvido", **ticket_data):
    return {
        "id": int(tr),
        "referencia": tr,
        "unidade": unit,
        "pedido": "Fixture",
        "orcamento": amount,
        "situacao": status,
        "ticket_raiz_dados": ticket_data,
    }


class LedgerTests(unittest.TestCase):
    def payload(self, *rows):
        with mock.patch.object(report, "UNITS", ["A", "B"]):
            return report.report_payload([], list(rows), date(2026, 8, 11))

    def test_missing_ineligible_and_out_of_scope_finance_keep_parent(self):
        candidates = {
            "missing": [],
            "in progress": [row("1001", "B", 80, status="Em andamento")],
            "out of scope": [row("1001", "C", 80)],
            "zero contribution": [row("1001", "B", 0)],
        }
        for name, children in candidates.items():
            with self.subTest(name=name):
                purchase = row("1000", "A", 100, financeirosVinculados=[{"tr": "1001"}])
                payload = self.payload(purchase, *children)
                self.assertEqual(payload["totals"]["spent"], "100")
                entry, = payload["units"][0]["entries"]
                self.assertEqual(entry["external_links"][0]["tr"], "1001")
                self.assertIn("mantido o valor do TR raiz", entry["warning"])

    def test_counted_eligible_child_replaces_parent_across_units(self):
        purchase = row("1000", "A", 100, financeirosVinculados=[{"tr": "1001"}])
        child = row("1001", "B", 80, compraVinculada={"tr": "1000"})
        payload = self.payload(purchase, child)
        self.assertEqual(payload["totals"]["spent"], "80")
        self.assertEqual(payload["units"][0]["entries"], [])
        self.assertEqual(payload["units"][1]["entries"][0]["root_tr"], "1001")

    def test_same_unit_finance_still_consolidates(self):
        purchase = row("1000", "A", 100, financeirosVinculados=[{"tr": "1001"}])
        child = row("1001", "A", 80, compraVinculada={"tr": "1000"})
        payload = self.payload(purchase, child)
        entry, = payload["units"][0]["entries"]
        self.assertEqual(entry["root_tr"], "1000")
        self.assertEqual(entry["counted_value"], "80")
        self.assertEqual(entry["financials"][0]["tr"], "1001")

    def test_partial_match_does_not_erase_parent(self):
        purchase = row("1000", "A", 100, financeirosVinculados=[{"tr": "1001"}, {"tr": "1002"}])
        child = row("1001", "B", 80, compraVinculada={"tr": "1000"})
        payload = self.payload(purchase, child)
        entry, = payload["units"][0]["entries"]
        self.assertEqual(entry["counted_value"], "100")
        self.assertIn("possível duplicidade", entry["warning"])


class ManifestTests(unittest.TestCase):
    def test_first_partial_run_and_later_partial_runs_preserve_other_reports(self):
        with TemporaryDirectory() as tmp:
            directory = Path(tmp)
            output = directory / "pdf"
            data = directory / "data"
            token = mock.Mock()
            token.read_text.return_value = "fixture-token"
            config = {"CUBO": {"name": "Cubo"}, "QI": {"name": "QI"}}
            balances = [{"marca": "QI", "unidade": "Q"}, {"marca": "CUBO", "unidade": "C"}]
            generator = mock.Mock()
            generator.DEFAULT_TOKEN_FILE = token
            generator.sql_query.return_value = balances
            generator.fetch_source_data.return_value = ([], [])
            generator.report_payload.side_effect = [{"totals": {"spent": str(i)}} for i in (1, 2, 3)]
            manifest = data / "manifest.json"
            with (
                mock.patch.multiple(brands, BRANDS=config, OUTPUT_DIR=output, DATA_DIR=data, report=generator),
                mock.patch.object(brands, "configure"),
                mock.patch("builtins.print"),
            ):
                for brand, expected in (
                    ("QI", {"QI": "1"}),
                    ("CUBO", {"Cubo": "2", "QI": "1"}),
                    ("QI", {"Cubo": "2", "QI": "3"}),
                ):
                    with mock.patch("sys.argv", ["generate_reports", "--brands", brand]):
                        brands.main()
                    entries = json.loads(manifest.read_text(encoding="utf-8"))
                    self.assertEqual([(e["brand"], e["totals"]["spent"]) for e in entries], list(expected.items()))
            self.assertEqual(generator.generate_pdf.call_count, 3)


if __name__ == "__main__":
    unittest.main()
