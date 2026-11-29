import unittest
import hashlib
import ssl
from unittest.mock import patch
from postgres_store import PostgresStore, connection_failure_code, SUPABASE_CA


class PostgresBoundaryTests(unittest.TestCase):
    def test_official_supabase_ca_is_packaged_and_loadable(self):
        der = ssl.PEM_cert_to_DER_cert(SUPABASE_CA.read_text())
        self.assertEqual(hashlib.sha256(der).hexdigest(),
                         '807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa')
        ssl.create_default_context(cafile=str(SUPABASE_CA))

    def test_connection_diagnostics_do_not_return_credentials(self):
        for message, expected in [
            ('connection to private-host: SSL error: certificate verify failed', 'TLS_CERTIFICATE'),
            ('password authentication failed for user private-user', 'DATABASE_PASSWORD'),
            ('Tenant or user not found', 'POOLER_TENANT'),
            ('connection timeout expired', 'CONNECTION_TIMEOUT'),
            ('Network is unreachable', 'NETWORK_ADDRESS'),
            ('unknown failure with secret-value', 'CONNECTION_FAILED'),
        ]:
            self.assertEqual(connection_failure_code(Exception(message)), expected)

    def test_wrong_project_rejected_before_opening_connection(self):
        store = PostgresStore({'DATABASE_URL': 'postgresql://postgres:synthetic@db.other.supabase.co/postgres',
                               'SCHEDULER_PROJECT_REF': 'school'})
        with patch('postgres_store.psycopg.connect') as connect:
            with self.assertRaises(ValueError):
                with store.connect():
                    pass
            connect.assert_not_called()

    def test_pooler_disables_prepared_statements_and_cannot_disable_tls(self):
        store = PostgresStore({'DATABASE_URL': 'postgresql://postgres.school:synthetic@aws-1-region.pooler.supabase.com:6543/postgres?sslmode=disable&options=bad',
                               'SCHEDULER_PROJECT_REF': 'school'})
        with patch('postgres_store.psycopg.connect') as connect:
            with store.connect() as db:
                db.execute('SELECT id FROM workspaces WHERE id=?', ('example',))
            address = connect.call_args.args[0]
            self.assertNotIn('sslmode', address)
            self.assertNotIn('options=', address)
            self.assertEqual(connect.call_args.kwargs['sslmode'], 'verify-full')
            self.assertEqual(connect.call_args.kwargs['sslrootcert'], str(SUPABASE_CA))
            self.assertIsNone(connect.call_args.kwargs['prepare_threshold'])
            connection = connect.return_value.__enter__.return_value
            connection.execute.assert_any_call('SET LOCAL search_path=sncs_scheduler')
            connection.execute.assert_any_call('SELECT id FROM workspaces WHERE id=%s', ('example',))

    def test_missing_database_url_fails_closed(self):
        with self.assertRaises(ValueError):
            with PostgresStore({}).connect():
                pass
