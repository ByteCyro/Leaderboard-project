"""Run on an external backup worker; download private Storage with server credentials."""
import json
import os
import shutil
import sys
import urllib.parse
import urllib.request
from pathlib import Path

origin = os.environ['SUPABASE_URL'].rstrip('/')
key = os.environ['SUPABASE_SERVICE_ROLE_KEY']
bucket = os.environ['SUPABASE_STORAGE_BUCKET']
if not origin.startswith('https://'):
    raise SystemExit('Storage backup requires HTTPS.')
target = Path(sys.argv[1]).resolve()
target.mkdir(parents=True, exist_ok=False)
headers = {'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, request_headers, newurl):
        raise RuntimeError('Storage redirect rejected.')

opener = urllib.request.build_opener(NoRedirect)

def request(path, body=None):
    return opener.open(urllib.request.Request(origin + path, data=None if body is None else json.dumps(body).encode(), headers=headers), timeout=60)

pending = ['']
count = 0
while pending:
    prefix = pending.pop()
    offset = 0
    while True:
        with request('/storage/v1/object/list/' + urllib.parse.quote(bucket, safe=''), {'prefix': prefix, 'limit': 1000, 'offset': offset, 'sortBy': {'column': 'name', 'order': 'asc'}}) as response:
            entries = json.load(response)
        if not isinstance(entries, list):
            raise RuntimeError('Invalid Storage listing.')
        for entry in entries:
            name = entry['name']
            if name in ('', '.', '..') or '/' in name or '\\' in name:
                raise RuntimeError('Invalid Storage object name.')
            path = prefix + name
            if not entry.get('id'):
                pending.append(path + '/')
                continue
            dest = target / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            with request('/storage/v1/object/authenticated/' + urllib.parse.quote(bucket, safe='') + '/' + urllib.parse.quote(path, safe='/')) as response, dest.open('xb') as output:
                shutil.copyfileobj(response, output)
            count += 1
        if len(entries) < 1000:
            break
        offset += len(entries)
print('Backed up', count, 'Storage objects.')
