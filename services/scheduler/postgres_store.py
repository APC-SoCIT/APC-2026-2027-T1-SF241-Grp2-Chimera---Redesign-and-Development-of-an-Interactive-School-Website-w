"""Durable scheduler storage in the existing school's PostgreSQL database."""
import os
import sys
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse

import psycopg
from psycopg.rows import dict_row

from app import Store

SUPABASE_CA = Path(__file__).parent / 'certs' / 'supabase-root-2021.crt'

def connection_failure_code(error):
    """Classify failures without putting credentials or connection strings in logs."""
    message = str(error).lower()
    if 'certificate' in message or 'ssl error' in message:
        return 'TLS_CERTIFICATE'
    if 'password authentication failed' in message:
        return 'DATABASE_PASSWORD'
    if 'tenant or user not found' in message:
        return 'POOLER_TENANT'
    if 'timeout' in message or 'timed out' in message:
        return 'CONNECTION_TIMEOUT'
    if any(v in message for v in ['network is unreachable', 'could not translate host', 'name or service not known', 'connection refused']):
        return 'NETWORK_ADDRESS'
    return 'CONNECTION_FAILED'


class Statements:
    def __init__(self, connection):
        self.connection = connection

    def execute(self, sql, parameters=()):
        # Store's statements contain no question-mark literals or SQL identifiers
        # from user input. Only parameter syntax differs between the drivers.
        return self.connection.execute(sql.replace('?', '%s'), parameters)


class PostgresStore(Store):
    def __init__(self, env=None):
        self.env = os.environ if env is None else env

    @contextmanager
    def connect(self):
        address = self.env.get('DATABASE_URL', '')
        if not address:
            raise ValueError('Scheduler DATABASE_URL is missing. Add it to the Production environment and redeploy.')
        parsed = urlparse(address)
        expected = self.env.get('SCHEDULER_PROJECT_REF', '')
        if parsed.scheme not in ('postgres', 'postgresql') or not expected:
            raise ValueError('Use the PostgreSQL connection string from Supabase Connect for DATABASE_URL, and configure SCHEDULER_PROJECT_REF.')
        if parsed.hostname != f'db.{expected}.supabase.co' and not (
            (parsed.hostname or '').endswith('.pooler.supabase.com')
            and parsed.username == f'postgres.{expected}'
        ):
            raise ValueError('DATABASE_URL does not match the SNCS Supabase project. Use its direct or session/transaction pooler connection string.')
        # Connection-string SSL settings cannot override certificate verification.
        query = [(k, v) for k, v in parse_qsl(parsed.query) if not k.startswith('ssl') and k != 'options']
        address = urlunparse(parsed._replace(query=urlencode(query)))
        try:
            connection = psycopg.connect(address, connect_timeout=10, row_factory=dict_row,
                                         sslmode='verify-full', sslrootcert=str(SUPABASE_CA),
                                         prepare_threshold=None)
        except psycopg.OperationalError as error:
            print('Scheduler database connection:', connection_failure_code(error), file=sys.stderr)
            raise
        with connection as connection:
            connection.execute('SET LOCAL search_path=sncs_scheduler')
            connection.execute('SET LOCAL statement_timeout=15000')
            yield Statements(connection)

    def lock(self, db):
        # All workspace edits and publication transitions serialize, including
        # the first insert, so revision checks cannot race across instances.
        db.execute('SELECT pg_advisory_xact_lock(1936614259, 1)')

    def initialize(self):
        with self.connect() as db:
            db.connection.execute((Path(__file__).parent / 'schema.sql').read_text())

    def health(self):
        with self.connect() as db:
            db.execute('SELECT id FROM workspaces LIMIT 0')
            db.execute('SELECT id FROM runs LIMIT 0')
        return {'storage': 'supabase', 'project': self.env['SCHEDULER_PROJECT_REF']}
