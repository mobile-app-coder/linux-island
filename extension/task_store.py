"""Single-user, transactional storage shared by the Shell, CLI and MCP clients."""
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing
from datetime import date, datetime, timezone

PRIORITIES = ('high', 'medium', 'low')
SOURCES = ('Bug', 'TZ', 'Trello', 'Direct')
FIELDS = ('title', 'priority', 'minutes', 'owner', 'source', 'reference', 'brief', 'needs', 'planned_for')
LIMITS = {'title': 160, 'owner': 40, 'reference': 300, 'brief': 8000}


def directory():
    return Path(os.environ.get('XDG_STATE_HOME') or Path.home()/'.local/state')/'shahriyor-island'


def string(value, name, required=False):
    if not isinstance(value, str) or '\0' in value or (required and not value.strip()):
        raise ValueError(f'Invalid {name}')
    value = value.strip()
    if name != 'brief':
        value = ' '.join(value.split())
    if len(value) > LIMITS[name]:
        raise ValueError(f'{name} is longer than {LIMITS[name]} characters')
    return value


def plan_date(value):
    if value == 'today':
        return date.today().isoformat()
    if value == '':
        return ''
    if not isinstance(value,str) or len(value)!=10 or date.fromisoformat(value).isoformat()!=value:
        raise ValueError('Choose today, YYYY-MM-DD or an empty string to clear the planned date')
    return value


def validate(t):
    t['planned_for']=plan_date(t.get('planned_for',''))
    for key in LIMITS:
        t[key] = string(t[key], key, key in ('title', 'owner'))
    if t['priority'] not in PRIORITIES or t['source'] not in SOURCES:
        raise ValueError('Choose a valid priority and source')
    if type(t['minutes']) is not int or not 1 <= t['minutes'] <= 1440:
        raise ValueError('Estimate must be 1 to 1440 whole minutes')
    if not isinstance(t['needs'], list) or any(type(i) is not int for i in t['needs']):
        raise ValueError('Dependencies must be a list of task numbers')
    t['needs'] = list(dict.fromkeys(t['needs']))


def plan(tasks):
    """Topological order for layout, with a serial work queue per agent for the estimate."""
    remaining = set(tasks)
    levels, agents, ordered = {}, {}, []
    for t in tasks.values():
        if not set(t['needs']).issubset(tasks):
            raise ValueError('A prerequisite does not exist')
        t['blocked_by'] = [n for n in t['needs'] if t_needs_work(tasks[n])]
        if t['blocked_by'] and t['state'] != 'pending':
            raise ValueError('Pause or reopen the task before adding unfinished prerequisites')
        t['status'] = ('blocked' if t['blocked_by'] else 'ready') if t['state'] == 'pending' else t['state']
    while remaining:
        batch = [tasks[i] for i in remaining if not remaining.intersection(tasks[i]['needs'])]
        if not batch:
            raise ValueError('These dependencies would create a cycle')
        batch.sort(key=lambda t: (t['state'] != 'working', PRIORITIES.index(t['priority']), t['id']))
        for t in batch:
            i = t['id']
            remaining.remove(i)
            levels[i] = max((levels[n]+1 for n in t['needs']), default=0)
            t['level'] = levels[i]
            ordered.append(t)
    # Schedule available work first. A task behind a long dependency must
    # not reserve an idle agent while another task is ready.
    pending = {t['id'] for t in ordered if t_needs_work(t)}
    ends = {}
    while pending:
        def rank(i):
            t = tasks[i]
            start = max(agents.get(t['owner'].casefold(), 0),
                        max((ends.get(n, 0) for n in t['needs']), default=0))
            return start, t['state'] != 'working', PRIORITIES.index(t['priority']), i
        i = min((i for i in pending if not pending.intersection(tasks[i]['needs'])), key=rank)
        t = tasks[i]
        ends[i] = agents[t['owner'].casefold()] = rank(i)[0] + t['minutes']
        pending.remove(i)
    return {'tasks': sorted(ordered, key=lambda t:t['id']), 'estimate': max(ends.values(), default=0),
            'effort': sum(t['minutes'] for t in ordered if t_needs_work(t))}


def t_needs_work(t):
    return t['state'] != 'done'


def edit(tasks, action, args, actor, last_removed=0):
    args = dict(args)
    if action == 'add':
        i = max(last_removed, max(tasks, default=0)) + 1
        t = dict(id=i, title='', owner=actor, minutes=30, priority='medium', needs=[],
                 source='Direct', reference='', brief='', state='pending', created_by=actor, version=0)
        tasks[i] = t
    else:
        i = args.pop('id', None)
        if type(i) is not int or i not in tasks:
            raise ValueError('Unknown task number')
        t = tasks[i]
        version=args.pop('version', t['version'])
        if type(version) is not int or version != t['version']:
            raise ValueError('Another agent changed this task. Reopen it to get the latest version.')
    changed = [t]
    if action in ('add','update'):
        for key in FIELDS:
            if key in args:
                t[key] = args.pop(key)
        if action == 'update' and t['state']=='working' and t['owner']!=t['worker']:
            t['state']='pending'
        validate(t)
    elif action=='remove':
        dependents=sorted(item['id'] for item in tasks.values() if i in item['needs'])
        if dependents:
            raise ValueError('Remove this prerequisite from these tasks first: '+', '.join(map(str,dependents)))
        if t['state']=='working' and actor not in ('You',t['owner']):
            raise ValueError('Already in progress with '+t['owner'])
        del tasks[i]
        changed=[]
    elif action in ('start','claim','complete','pause'):
        if t['state']=='done':
            raise ValueError('This task is already complete')
        if any(t_needs_work(tasks[n]) for n in t['needs']):
            raise ValueError('Finish the prerequisites first')
        if action in ('start','claim') and t['state']=='working':
            raise ValueError('Already in progress with '+t['owner'])
        if t['state']=='working' and actor not in ('You',t['owner']):
            raise ValueError('Already in progress with '+t['owner'])
        if action=='pause' and t['state']!='working':
            raise ValueError('This task is not running')
        if action=='claim' or (action=='start' and actor!='You'):
            t['owner']=actor
        t['state']={'complete':'done','pause':'pending'}.get(action,'working')
        if t['state']=='working':
            t['worker']=t['owner']
    elif action=='reopen':
        if t['state']!='done':
            raise ValueError('Only completed tasks can be reopened')
        affected={i}
        for item in sorted(tasks.values(), key=lambda x:x['level']):
            if affected.intersection(item['needs']):
                affected.add(item['id'])
                if item['state']!='pending':
                    changed.append(item)
        for item in changed:
            item['state']='pending'
    else:
        raise ValueError('Unknown task action')
    if args:
        raise ValueError('Unexpected fields: '+', '.join(args))
    for item in changed:
        if item['state']!='working':
            item.pop('worker',None)
        item['version']+=1
        item['updated_by']=actor
        item['updated_at']=datetime.now(timezone.utc).isoformat(timespec='seconds')
    return i


def import_cards(tasks, board, member, actor, last_removed):
    ids={m['id'] for m in board.get('members',[]) if member in (m.get('id'),m.get('username'))}
    ids.add(member)
    existing={t['reference'] for t in tasks.values() if t['source']=='Trello'}
    added=[]
    for card in board['cards']:
        if card.get('closed') or card.get('dueComplete') or not ids.intersection(card.get('idMembers',[])):
            continue
        ref=card.get('shortUrl') or card['id']
        if ref in existing:
            continue
        added.append(edit(tasks,'add',dict(title=card['name'][:160],owner='You',source='Trello',
                         reference=ref,brief=card.get('desc','')[:8000]),actor,last_removed))
        existing.add(ref)
    return added


def execute(action, args, actor='You'):
    actor=string(actor, 'owner', True)
    base=directory()
    base.mkdir(mode=0o700,parents=True,exist_ok=True)
    reading=action in ('list','get')
    with closing(sqlite3.connect(base/'tasks.sqlite3', timeout=4)) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
        db.execute('BEGIN' if reading else 'BEGIN IMMEDIATE')
        tasks={i:json.loads(data) for i,data in db.execute('SELECT id,data FROM tasks')}
        for t in tasks.values():
            t.setdefault('planned_for','')
        summary=plan(tasks)
        if action=='get':
            if type(args.get('id')) is not int or args['id'] not in tasks:
                raise ValueError('Unknown task number')
            return tasks[args['id']]
        if action=='list':
            result=summary
            if 'planned_for' in args:
                args=dict(args,planned_for=plan_date(args['planned_for']))
            if args:
                result['tasks']=[t for t in result['tasks'] if all(t[k]==v for k,v in args.items())]
            return result
        # Retain only retired numbers. An old agent must never target a new
        # task with the same ID and version, even after removing the last row.
        if action in ('add','import','remove'):
            db.execute('CREATE TABLE IF NOT EXISTS removed_ids(id INTEGER PRIMARY KEY)')
        if action=='remove':
            i=edit(tasks,action,args,actor)
            db.execute('INSERT INTO removed_ids VALUES(?)',(i,))
            db.execute('DELETE FROM tasks WHERE id=?',(i,))
            # Older stdio clients still compute max(active IDs) + 1.
            db.execute("""CREATE TRIGGER IF NOT EXISTS prevent_id_reuse BEFORE INSERT ON tasks
                          WHEN EXISTS(SELECT 1 FROM removed_ids WHERE id=NEW.id)
                          BEGIN SELECT RAISE(ABORT,'Retired task number. Reconnect Island MCP and retry.'); END""")
            return {'removed':i}
        last_removed=0
        if action in ('add','import'):
            last_removed=db.execute('SELECT COALESCE(MAX(id),0) FROM removed_ids').fetchone()[0]
        old={i:t['version'] for i,t in tasks.items()}
        if action=='import':
            ids=import_cards(tasks,args['board'],args['member'],actor,last_removed)
        else:
            ids=[edit(tasks,action,args,actor,last_removed)]
        plan(tasks)
        for i,t in tasks.items():
            if old.get(i)!=t['version']:
                # Dependency status and finish estimates are computed on read.
                record={k:v for k,v in t.items() if k not in ('level','status','blocked_by')}
                db.execute('INSERT OR REPLACE INTO tasks VALUES(?,?)',(i,json.dumps(record)))
        return {'added':ids} if action=='import' else tasks[ids[0]]
