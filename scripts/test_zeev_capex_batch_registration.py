import unittest
from unittest.mock import patch

from scripts import zeev_capex_sync as sync


class CapexBatchRegistrationTests(unittest.TestCase):
    def run_batch(self, response):
        with patch.dict(sync.os.environ, {
            "ZEEV_TICKET_IDS": "1016,1015",
            "ZEEV_TARGET_UNIDADE": "Unidade A",
            "ZEEV_REGISTER_PAUSE_SECONDS": "0",
        }), patch.object(sync, "request_json", return_value=response):
            return sync.register_capex_items()

    def test_preserves_consolidated_records_and_adds_no_duplicate(self):
        consolidated = {"financeTr": 1015, "purchaseTr": 1001}
        result = self.run_batch({
            "ok": True,
            "inserted": [{"tr": 1016}],
            "consolidated": [consolidated],
            "errors": [{"tr": 1016, "step": "anexos", "error": "arquivo indisponivel"}],
        })
        self.assertTrue(result["ok"])
        self.assertEqual(result["consolidated"], [consolidated])
        self.assertEqual(len(result["errors"]), 1)

    def test_gateway_success_does_not_hide_per_ticket_failure(self):
        result = self.run_batch({
            "ok": True,
            "inserted": [{"tr": 1016}],
            "errors": [{"tr": 1015, "error": "falha na gravacao"}],
        })
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"], [{"tr": 1015, "error": "falha na gravacao"}])

    def test_does_not_report_success_for_a_ticket_absent_from_the_reply(self):
        result = self.run_batch({"ok": True, "inserted": [{"tr": 1016}]})
        self.assertFalse(result["ok"])
        self.assertEqual(result["errors"][0]["trs"], [1015])

    def test_intentional_skip_is_reported(self):
        skipped = [{"tr": 1016, "reason": "ja_existe_em_capex"},
                   {"tr": 1015, "reason": "valor_nao_encontrado_no_zeev"}]
        result = self.run_batch({"ok": True, "skipped": skipped})
        self.assertTrue(result["ok"])
        self.assertEqual(result["skipped"], skipped)

    def test_negative_gateway_acknowledgement_is_not_treated_as_success(self):
        result = self.run_batch({"ok": False})
        self.assertFalse(result["ok"])
        self.assertEqual(set(result["errors"][0]["trs"]), {1015, 1016})
