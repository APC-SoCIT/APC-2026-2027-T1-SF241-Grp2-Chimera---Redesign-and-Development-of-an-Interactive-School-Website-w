"""Exercise hosted storage policy and atomic linking against a real local DB.

The separate PostgreSQL migration tests exercise the actual Teacher RPC.
"""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from contextlib import contextmanager
from app import Store, Conflict
from postgres_store import PostgresStore
from test_rooms import room_data

ACTOR = '00000000-0000-4000-8000-000000000001'


class SqliteHostedStore(PostgresStore):
    def __init__(self, path):
        self.env = {}
        self.public_path = str(path) + '.public'
        Store.__init__(self, path)
        with self.connect() as db:
            db.executescript('''
                CREATE TABLE public.users(id INTEGER PRIMARY KEY,full_name TEXT,role TEXT,account_status TEXT,auth_user_id TEXT);
                CREATE TABLE public.terms(id INTEGER PRIMARY KEY,school_year TEXT,name TEXT,UNIQUE(school_year,name));
                CREATE TABLE public.teachers(id INTEGER PRIMARY KEY,teacher_code TEXT UNIQUE,full_name TEXT,user_id INTEGER UNIQUE);
                CREATE TABLE public.schedule_runs(id INTEGER PRIMARY KEY,term_id INTEGER,status TEXT);
                INSERT INTO public.users VALUES(1,'Coordinator','academic_coordinator','active','00000000-0000-4000-8000-000000000001');
                INSERT INTO public.users VALUES(2,'Teacher A','teacher','active',null),(3,'Teacher B','teacher','active',null);
            ''')

    @contextmanager
    def connect(self):
        with Store.connect(self) as db:
            db.execute('ATTACH DATABASE ? AS public', (self.public_path,))
            class Adapter:
                def execute(self, sql, parameters=()):
                    return db.execute(sql.replace('?::uuid', '?'), parameters)
                def executescript(self, sql):
                    return db.executescript(sql)
            yield Adapter()

    def lock(self, db):
        # Re-entering the same write transaction is intentional for save_links.
        if not db.execute('SELECT 1').connection.in_transaction:
            db.execute('BEGIN IMMEDIATE')


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.store = SqliteHostedStore(Path(self.folder.name) / 'scheduler.sqlite')
        self.data = room_data()
        self.data.update(demo=False, confirmed=True)
        self.links = dict(zip([t['id'] for t in self.data['teachers']], [2, 3]))

    def test_account_linking_and_revision_save_commit_together(self):
        saved = self.store.school_links(self.data, None, self.links)
        self.assertEqual([1, 2], [t['public_teacher_id'] for t in saved['data']['teachers']])
        self.assertEqual(saved['data'], self.store.get_workspace(saved['id'])['data'])
        changed = {**self.data, 'period': 'Invalid account QA'}
        with self.assertRaises(ValueError):
            self.store.school_links(changed, None, {**self.links, self.data['teachers'][0]['id']: 1})
        with self.store.connect() as db:
            self.assertEqual(1, db.execute('SELECT count(*) FROM public.terms').fetchone()[0])
        with self.assertRaises(Conflict):
            self.store.school_links(saved['data'], 'stale', self.links)
        self.assertEqual(saved['revision'], self.store.get_workspace(saved['id'])['revision'])

    def test_publication_requires_configured_authority_and_records_real_actors(self):
        saved = self.store.school_links(self.data, None, self.links)
        run = self.store.generate(saved['id'], saved['revision'], 2, ACTOR)
        self.assertTrue(run['result']['verified'])
        with self.assertRaises(PermissionError):
            self.store.publish(run['id'], 'QA reviewer', ACTOR, 'academic_coordinator')
        self.assertEqual('draft', self.store.run(run['id'])['status'])
        self.store.env['SCHEDULER_PUBLISHER_ROLE'] = 'academic_coordinator'
        with self.assertRaises(PermissionError):
            self.store.publish(run['id'], 'QA reviewer', ACTOR, 'teacher')
        published = self.store.publish(run['id'], 'QA reviewer', ACTOR, 'academic_coordinator')
        self.assertEqual('published', published['status'])
        self.assertEqual(ACTOR, published['generated_by'])
        self.assertEqual(ACTOR, published['published_by'])
        second = self.store.generate(saved['id'], saved['revision'], 2, ACTOR)
        self.store.publish(second['id'], 'QA reviewer', ACTOR, 'academic_coordinator')
        self.assertEqual('superseded', self.store.run(run['id'])['status'])

    def test_missing_account_or_unknown_generation_actor_cannot_replace_published_version(self):
        saved = self.store.school_links(self.data, None, self.links)
        self.store.env['SCHEDULER_PUBLISHER_ROLE'] = 'academic_coordinator'
        run = self.store.generate(saved['id'], saved['revision'], 2, ACTOR)
        self.store.publish(run['id'], 'QA reviewer', ACTOR, 'academic_coordinator')
        historical = self.store.generate(saved['id'], saved['revision'], 2)
        with self.assertRaises(ValueError):
            self.store.publish(historical['id'], 'QA reviewer', ACTOR, 'academic_coordinator')
        with self.store.connect() as db:
            db.execute("UPDATE public.users SET account_status='inactive' WHERE id=2")
        new_run = self.store.generate(saved['id'], saved['revision'], 2, ACTOR)
        with self.assertRaises(ValueError):
            self.store.publish(new_run['id'], 'QA reviewer', ACTOR, 'academic_coordinator')
        self.assertEqual('published', self.store.run(run['id'])['status'])
