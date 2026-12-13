"""Read an existing Spotlight data directory without modifying SQLite files."""
import base64
import json
import sqlite3
import sys
from pathlib import Path

source = Path(sys.argv[1]).resolve()
if not source.is_dir():
    raise SystemExit('Choose the old mode directory containing board.sqlite.')
result = {}
for name in ('board', 'accounts', 'providers'):
    path = source / (name + '.sqlite')
    if not path.exists():
        continue
    db = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    tables = [r[0] for r in db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
    for table in tables:
        if not table.replace('_', '').isalnum():
            raise SystemExit('Invalid legacy table name.')
        rows = []
        for row in db.execute('SELECT rowid AS __sequence,* FROM "' + table + '" ORDER BY rowid'):
            rows.append({k: {'base64': base64.b64encode(v).decode('ascii')} if isinstance(v, bytes) else v for k, v in dict(row).items()})
        result[table] = rows
    db.close()
if 'profiles' not in result:
    raise SystemExit('board.sqlite was not found or has no profiles table.')
json.dump(result, sys.stdout, ensure_ascii=True)
