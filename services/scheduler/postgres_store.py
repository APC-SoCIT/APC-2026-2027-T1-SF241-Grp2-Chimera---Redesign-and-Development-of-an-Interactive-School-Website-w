"""Durable scheduler storage in the existing school's PostgreSQL database."""
import os
import sys
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse
from copy import deepcopy

import psycopg
from psycopg.rows import dict_row

from app import Store
from domain import integer, shape_error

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
            db.execute('SELECT id,generated_by,published_by,school_term_id FROM runs LIMIT 0')
        return {'storage': 'supabase', 'project': self.env['SCHEDULER_PROJECT_REF']}

    def catalog(self):
        with self.connect() as db:
            terms = db.execute('SELECT id,school_year,name FROM public.terms ORDER BY school_year DESC,name').fetchall()
            teachers = db.execute('SELECT id,teacher_code,full_name,user_id FROM public.teachers ORDER BY full_name').fetchall()
            accounts = db.execute("SELECT id,full_name FROM public.users WHERE role='teacher' AND account_status='active' ORDER BY full_name").fetchall()
        return dict(hosted=True, can_publish=self.env.get('SCHEDULER_PUBLISHER_ROLE') == 'academic_coordinator',
                    terms=terms, teachers=teachers, accounts=accounts)

    def school_links(self, data, revision, links):
        """Explicit account choices and the working copy commit together."""
        if shape_error(data) or not isinstance(links, dict):
            raise ValueError('Provide valid scheduling inputs and teacher account choices.')
        if data.get('demo') or data.get('trial'):
            raise ValueError('Demo and provisional trial periods cannot be linked to school accounts.')
        candidate = deepcopy(data)
        with self.connect() as db:
            self.lock(db)
            term = db.execute('INSERT INTO public.terms(school_year,name) VALUES (?,?) ON CONFLICT(school_year,name) DO UPDATE SET name=excluded.name RETURNING id',
                              (candidate['school_year'].strip(), candidate['period'].strip())).fetchone()
            candidate['school_term_id'] = term['id']
            for teacher in candidate['teachers']:
                if any(not isinstance(teacher.get(k), str) or not teacher[k].strip() for k in ['id', 'name']):
                    raise ValueError('Enter a teacher code and name before linking an account.')
                choice = links.get(teacher['id'])
                if choice in ['', None]:
                    teacher.pop('public_teacher_id', None)
                    continue
                account = integer(choice, 1, 9223372036854775807)
                if not db.execute("SELECT id FROM public.users WHERE id=? AND role='teacher' AND account_status='active'", (account,)).fetchone():
                    raise ValueError('Choose an active Teacher account from the school list.')
                existing = db.execute('SELECT id,full_name,user_id FROM public.teachers WHERE teacher_code=?', (teacher['id'],)).fetchone()
                if existing and (existing['user_id'] not in [None, account] or existing['full_name'] != teacher['name']):
                    raise ValueError(f'{teacher["id"]}: the school teacher code has a different name or account. Review it before linking.')
                linked = db.execute('SELECT id FROM public.teachers WHERE user_id=? AND teacher_code<>?', (account, teacher['id'])).fetchone()
                if linked:
                    raise ValueError('A Teacher account is already linked to another teacher code.')
                row = db.execute('INSERT INTO public.teachers(teacher_code,full_name,user_id) VALUES (?,?,?) ON CONFLICT(teacher_code) DO UPDATE SET user_id=excluded.user_id RETURNING id',
                                 (teacher['id'], teacher['name'], account)).fetchone()
                teacher['public_teacher_id'] = row['id']
            saved = self.save(candidate, revision, connection=db)
        return {**saved, 'data': candidate}

    def check_publication(self, db, data, actor, role, generation_actor):
        configured = self.env.get('SCHEDULER_PUBLISHER_ROLE')
        if configured != 'academic_coordinator' or role != configured:
            raise PermissionError('School publishing authority has not been configured. Draft preparation remains available.')
        if not actor or not db.execute("SELECT id FROM public.users WHERE auth_user_id=?::uuid AND role=? AND account_status='active'", (actor, configured)).fetchone():
            raise PermissionError('An active authorized publisher account is required.')
        if not generation_actor:
            raise ValueError('Generate a fresh draft with your signed-in account before publication.')
        if data.get('demo') or data.get('trial') or not data.get('rooms_enabled'):
            raise ValueError('Use confirmed school inputs with room checks enabled before publication.')
        term_id = integer(data.get('school_term_id'), 1, 32767)
        term = db.execute('SELECT school_year,name FROM public.terms WHERE id=?', (term_id,)).fetchone()
        if not term or (term['school_year'], term['name']) != (data['school_year'].strip(), data['period'].strip()):
            raise ValueError('Link this planning period to its school term before publication.')
        seen = set()
        for teacher in data['teachers']:
            teacher_id = integer(teacher.get('public_teacher_id'), 1, 9223372036854775807)
            linked = db.execute("SELECT t.id FROM public.teachers t JOIN public.users u ON u.id=t.user_id WHERE t.id=? AND t.teacher_code=? AND t.full_name=? AND u.role='teacher' AND u.account_status='active'", (teacher_id, teacher['id'], teacher['name'])).fetchone()
            if not linked or teacher_id in seen:
                raise ValueError('Link every teacher to a distinct active Teacher account before publication.')
            seen.add(teacher_id)
        # One public-facing version per school term, even if a workspace was renamed.
        db.execute("UPDATE runs SET status='superseded' WHERE school_term_id=? AND status='published'", (term_id,))
        db.execute("UPDATE public.schedule_runs SET status='superseded' WHERE term_id=? AND status='published'", (term_id,))
        return term_id
