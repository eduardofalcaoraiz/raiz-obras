import io
import unittest
import urllib.error
from unittest import mock

from scripts import zeev_capex_sync as sync


class GatewayBlockTests(unittest.TestCase):
    def test_gateway_denial_is_not_retried_or_returned_as_empty(self):
        body = b'<html><h2>The request is blocked.</h2></html>'
        error = urllib.error.HTTPError(sync.ZEEV_BASE_URL, 403, 'Forbidden', {}, io.BytesIO(body))
        with mock.patch.object(sync, 'ZEEV_TOKEN', 'test-token'), mock.patch.object(
            sync.urllib.request, 'urlopen', side_effect=error
        ) as transport, mock.patch.object(sync.time, 'sleep') as sleep:
            with self.assertRaises(sync.ZeevAccessBlocked) as raised:
                sync.request_json('POST', sync.ZEEV_BASE_URL + '/api/2/instances/report', payload={'page': 1})
        self.assertEqual(transport.call_count, 1)
        sleep.assert_not_called()
        self.assertNotIn('<html>', str(raised.exception))
        self.assertNotIn('test-token', str(raised.exception))
        self.assertFalse(sync.is_transient_http_error(str(raised.exception)))

    def test_json_permission_error_not_misclassified_as_gateway(self):
        self.assertFalse(sync.zeev_gateway_block(403, '{"error":"permission denied"}'))
        self.assertFalse(sync.zeev_gateway_block(401, 'The request is blocked'))

    def test_credentials_only_for_exact_origin(self):
        self.assertTrue(sync.same_api_origin(sync.ZEEV_BASE_URL + '/api/2/instances/report', sync.ZEEV_BASE_URL))
        for url in [sync.ZEEV_BASE_URL + '.evil.test/api', sync.ZEEV_BASE_URL + ':8443/api', sync.ZEEV_BASE_URL.replace('https:', 'http:')]:
            self.assertFalse(sync.same_api_origin(url, sync.ZEEV_BASE_URL))

    def test_ticket_lookup_never_uses_the_first_unrelated_result(self):
        wrong = {"id": 245001, "formFields": [{"name": "valorTotal", "value": "99"}]}
        exact = {"id": 245002, "formFields": [{"name": "valorTotal", "value": "10"}]}
        with mock.patch.object(sync, 'report_instance', return_value=[wrong]), mock.patch.object(
            sync, 'request_json', return_value=exact
        ):
            row, fields = sync.instance_fields(245002, ["valorTotal"])
        self.assertEqual(row["id"], 245002)
        self.assertEqual([field["value"] for field in fields], ["10"])

    def test_wrong_identity_does_not_become_an_empty_success(self):
        with mock.patch.object(sync, 'report_instance', return_value=[{"id": 245001}]), mock.patch.object(
            sync, 'report_instance_get', return_value=[]
        ), mock.patch.object(sync, 'request_json', return_value={"id": 245003}):
            with self.assertRaisesRegex(RuntimeError, "TR exato"):
                sync.instance_fields(245002, [])

    def test_ticket_lookup_stops_after_gateway_denial(self):
        with mock.patch.object(sync, 'report_instance', side_effect=sync.ZeevAccessBlocked("blocked")) as report, \
             mock.patch.object(sync, 'request_json') as direct:
            with self.assertRaises(sync.ZeevAccessBlocked):
                sync.instance_fields(245002, ["valorTotal"])
        report.assert_called_once()
        direct.assert_not_called()


if __name__ == '__main__':
    unittest.main()
