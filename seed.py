"""Import exactly three protected tools from a private credentials JSON.

Usage: python seed.py /run/secrets/cts-credentials.json [--source-dir /sources]
JSON: {"admin_password":"...", "tools":[{"file":"source.html", "title":"Title",
"password":"distinct-random-password", "description":"...", "category":"...",
"tags":[], "icon":"code", "sort_order":0}, ...]}
The parent generates random credentials. This program never prints passwords.
Existing matching titles are skipped, making reruns idempotent.
"""
import argparse
import json
import os
from pathlib import Path
from app import create_app


def seed_tools(app, credentials, admin_password=None, source_dir=None):
    entries = credentials.get('tools')
    if not isinstance(entries, list) or len(entries) != 3:
        raise ValueError('Credentials must contain exactly three tools')
    passwords = [entry.get('password') for entry in entries]
    if any(not isinstance(p, str) or len(p)<8 for p in passwords) or len(set(passwords)) != 3:
        raise ValueError('Three distinct passwords of at least eight characters required')
    if len({entry.get('title') for entry in entries}) != 3:
        raise ValueError('Three distinct tool titles required')
    origin = app.config['PORTAL_ORIGIN']
    client = app.test_client()
    csrf = client.get('/api/session', base_url=origin).json['csrf']
    headers = {'Origin': origin, 'X-CSRF-Token': csrf}
    password = admin_password or credentials.get('admin_password') or os.getenv('ADMIN_PASSWORD')
    response = client.post('/api/admin/login',base_url=origin,headers=headers,json={'password':password})
    if response.status_code != 200: raise RuntimeError('Seed administrator authentication failed')
    existing = {t['title'] for t in client.get('/api/admin/tools',base_url=origin).json['tools']}
    created=[]
    for index, entry in enumerate(entries):
        if entry['title'] in existing: continue
        path = Path(entry.get('file') or entry.get('source') or '')
        if source_dir and not path.is_absolute(): path = Path(source_dir)/path
        data = dict(title=entry['title'],description=entry.get('description',''),category=entry.get('category','工具'),
                    tags=json.dumps(entry.get('tags',[]),ensure_ascii=False),icon=entry.get('icon','code'),
                    sort_order=str(entry.get('sort_order',index)),published='true',password=entry['password'])
        with path.open('rb') as html:
            data['file']=(html,path.name)
            response=client.post('/api/admin/tools',base_url=origin,headers=headers,data=data)
        if response.status_code != 201:
            raise RuntimeError('Seed upload failed: '+str(response.json))
        created.append(response.json['tool'])
    client.post('/api/admin/logout',base_url=origin,headers=headers)
    return created


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('credentials',type=Path)
    parser.add_argument('--source-dir',type=Path)
    args=parser.parse_args()
    credentials=json.loads(args.credentials.read_text(encoding='utf-8'))
    app=create_app()
    result=seed_tools(app,credentials,source_dir=args.source_dir)
    print(json.dumps({'created':result},ensure_ascii=False))


if __name__=='__main__': main()
