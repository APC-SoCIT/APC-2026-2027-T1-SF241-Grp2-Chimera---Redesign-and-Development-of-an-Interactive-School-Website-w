import os
import sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler

# The staging command places the scheduler package next to this api directory.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scheduler'))
from app import make_handler
from postgres_store import PostgresStore

secret = os.environ.get('SCHEDULER_INTERNAL_SECRET', '')
_implementation = make_handler(PostgresStore(), secret if len(secret) >= 32 else None, hosted=True)


class handler(BaseHTTPRequestHandler):
    """Explicit Vercel Python entrypoint using the shared request handlers."""
    log_message = _implementation.log_message
    trusted = _implementation.trusted
    actor = _implementation.actor
    respond = _implementation.respond
    guarded = _implementation.guarded
    do_GET = _implementation.do_GET
    get = _implementation.get
    do_POST = _implementation.do_POST
    post = _implementation.post
