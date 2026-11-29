"""Hosted boundary regression tests, without credentials or network services."""
import json
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from app import make_handler


class HostedHandlerTests(unittest.TestCase):
    def start(self, secret='x' * 32):
        class Storage:
            calls = 0
            def health(self):
                self.calls += 1
                return {'storage': 'supabase'}
            def generate(self, *args):
                raise AssertionError('Invalid duration reached generation')
        store = Storage()
        server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(store, secret, hosted=True))
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server, store

    def request(self, server, path, secret=None, body=None):
        client = HTTPConnection('127.0.0.1', server.server_port)
        headers = {'Host': 'scheduler.example.org', 'X-SNCS-Local': '1', 'Content-Type': 'application/json'}
        if secret:
            headers['X-SNCS-Gateway'] = secret
        client.request('POST' if body else 'GET', path, json.dumps(body) if body else None, headers)
        response = client.getresponse()
        result = response.status, json.loads(response.read())
        client.close()
        return result

    def test_requires_internal_secret_before_storage_access(self):
        server, store = self.start()
        self.assertEqual(self.request(server, '/api/health')[0], 403)
        self.assertEqual(self.request(server, '/api/health', 'wrong')[0], 403)
        self.assertEqual(store.calls, 0)

    def test_missing_secret_never_opens_hosted_api(self):
        server, _ = self.start(None)
        self.assertEqual(self.request(server, '/api/health')[0], 403)

    def test_authenticated_hosted_health_accepts_public_hostname(self):
        server, store = self.start()
        status, result = self.request(server, '/api/health', 'x' * 32)
        self.assertEqual(status, 200)
        self.assertEqual(result['storage'], 'supabase')
        self.assertEqual(store.calls, 1)

    def test_hosted_duration_leaves_request_timeout_margin(self):
        server, _ = self.start()
        status, _ = self.request(server, '/api/generate', 'x' * 32,
                                 {'id': 'test', 'revision': 'test', 'seconds': 300})
        self.assertEqual(status, 400)
