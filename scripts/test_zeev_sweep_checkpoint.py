import unittest
from unittest.mock import patch

from scripts import zeev_capex_sync as sync


class SweepCheckpointTests(unittest.TestCase):
    def collect(self, probes, tickets, **meta):
        ids = [1016, 1015, 1014]
        with patch.object(sync, "platform_existing_ticket_ids", return_value=set()), \
             patch.object(sync, "probe_capex_ticket_ids", return_value=probes), \
             patch.object(sync, "sync_ids", return_value=tickets), \
             patch.object(sync, "save_id_sweep_state") as save:
            sweep = sync.collect_sweep_candidate_tickets(ids, {"nextCursor": 1200, **meta})
        save.assert_not_called()
        return sweep

    def test_collect_is_read_only_and_honors_wrap(self):
        sweep = self.collect(
            [{"tr": 1016, "ok": True, "isCapex": True},
             {"tr": 1015, "ok": True, "isCapex": False},
             {"tr": 1014, "ok": False, "error": "GET endpoint -> HTTP 404: not found"}],
            [{"zeev_instance_id": 1016}],
        )
        self.assertEqual(sweep["nextCursor"], 1200)
        self.assertEqual(sweep["retryTicketCount"], 0)
        with patch.object(sync, "save_id_sweep_state", return_value=True) as save:
            self.assertTrue(sync.save_sweep_checkpoint(sweep, {"ok": True, "found": 1, "new": 0, "updated": 1}, 1))
        save.assert_called_once_with(1200, 3, 1, 1, state_id="zeev-capex-id-sweep")

    def test_temporary_error_or_missing_ticket_holds_checkpoint(self):
        sweep = self.collect(
            [{"tr": 1016, "ok": True, "isCapex": True},
             {"tr": 1015, "ok": False, "error": "GET endpoint -> HTTP 500: downstream HTTP 404"},
             {"tr": 1014, "ok": True, "isCapex": False}],
            [],
        )
        self.assertTrue(sweep["partial"])
        self.assertEqual(sweep["retryTicketIds"], [1015, 1016])
        with patch.object(sync, "save_id_sweep_state") as save:
            self.assertFalse(sync.save_sweep_checkpoint(sweep, {"ok": True, "found": 0, "new": 0, "updated": 0}, 0))
        save.assert_not_called()

    def test_head_only_does_not_reset_a_backlog_checkpoint(self):
        probes = [{"tr": tr, "ok": True, "isCapex": False} for tr in (1016, 1015, 1014)]
        sweep = self.collect(probes, [], strategy="head-plus-backlog", latest=1016, head=3)
        self.assertIsNone(sweep["nextCursor"])

    def test_ingest_failure_leaves_existing_cursor_intact(self):
        batch = {"tickets": [{"zeev_instance_id": 1016}], "scanned": 3, "found": 1,
                 "stateId": "zeev-capex-id-sweep", "nextCursor": 1013}
        with patch.object(sync, "collect_id_sweep_tickets", return_value=batch), \
             patch.object(sync, "ingest", side_effect=RuntimeError("ingest failed")), \
             patch.object(sync, "save_id_sweep_state") as save:
            with self.assertRaisesRegex(RuntimeError, "ingest failed"):
                sync.id_sweep_capex()
        save.assert_not_called()

    def test_incomplete_ingest_and_manual_runs_do_not_advance(self):
        sweep = {"nextCursor": 1013, "stateId": "test", "scanned": 3, "found": 2}
        with patch.object(sync, "save_id_sweep_state") as save:
            self.assertFalse(sync.save_sweep_checkpoint(sweep, {"ok": True, "found": 2, "new": 0, "updated": 1}, 2))
            self.assertFalse(sync.save_sweep_checkpoint(
                {**sweep, "strategy": "manual-window"}, {"ok": True, "found": 2, "new": 1, "updated": 1}, 2,
            ))
        save.assert_not_called()


if __name__ == "__main__":
    unittest.main()
