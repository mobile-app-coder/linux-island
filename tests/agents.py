#!/usr/bin/python3
"""End-to-end tests of the installed transport shape with an isolated state directory."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

command = str(Path(__file__).resolve().parent.parent/'extension/island-tasks')


class Client:
    def __init__(self, actor, stack):
        self.proc = stack.enter_context(subprocess.Popen(
            [command, 'mcp', actor], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
        stack.callback(self.proc.stdin.close)
        self.serial = 0
        assert self.rpc('initialize', {'protocolVersion':'2025-06-18'})['protocolVersion']=='2025-06-18'
        tools={tool['name']:tool for tool in self.rpc('tools/list',{})['tools']}
        assert tools['island_remove']['annotations']['destructiveHint']

    def rpc(self, method, args):
        self.serial += 1
        print(json.dumps(dict(jsonrpc='2.0',id=self.serial,method=method,params=args)),
              file=self.proc.stdin,flush=True)
        response=json.loads(self.proc.stdout.readline())
        assert response['id']==self.serial
        return response['result']

    def call(self, method, **args):
        r=self.rpc('tools/call',dict(name='island_'+method,arguments=args))
        text=r['content'][0]['text']
        if r['isError']:
            raise ValueError(text)
        return json.loads(text)

    def reject(self, method, **args):
        try:
            self.call(method,**args)
        except ValueError:
            return
        raise AssertionError('Unexpected success '+method)


with TemporaryDirectory() as tmp, ExitStack() as stack:
    os.environ['XDG_STATE_HOME']=tmp
    a,b,c=(Client(name,stack) for name in ('Codex','Claude','Gemini'))
    a.call('add',title='Reproduce',minutes=15,priority='high',source='Bug',reference='284')
    b.call('add',title='Fix',minutes=40,needs=[1])
    a.call('add',title='Verify',minutes=20,needs=[2],source='TZ')
    c.call('add',title='Template',minutes=30,source='Trello')
    b.call('add',title='Export',minutes=10,priority='low',needs=[3,4])
    plan=c.call('list')
    assert (plan['estimate'],plan['effort'])==(85,115)
    assert [t['id'] for t in b.call('list',status='ready')['tasks']]==[1,4]
    assert b.call('get',id=1)['created_by']=='Codex'
    from datetime import date
    today=date.today().isoformat()
    assert c.call('update',id=1,planned_for='today')['planned_for']==today
    assert [t['id'] for t in b.call('list',planned_for=today)['tasks']]==[1]
    assert json.loads(subprocess.check_output([command,'list','--planned-for','today']))['tasks'][0]['id']==1
    b.reject('update',id=2,planned_for='2026-02-29')
    a.call('update',id=1,planned_for='')
    assert not c.call('list',planned_for='today')['tasks']
    a.reject('update',id=1,needs=[5])
    a.reject('update',id=1,needs=[1])
    a.reject('add',title='Missing',needs=[111])
    a.reject('add',title='Zero',minutes=0)
    a.reject('update',id=2,priority='urgent')
    c.reject('claim',id=2)
    b.reject('complete',id=5)
    def claim(client):
        try:
            return client.call('claim',id=1)['owner']
        except ValueError:
            return None
    with ThreadPoolExecutor(2) as pool:
        claims=list(pool.map(claim,(a,b)))
    assert claims.count(None)==1,claims
    winner,other=(a,b) if claims[0] else (b,a)
    other.reject('complete',id=1)
    winner.call('pause',id=1)
    a.call('complete',id=1)
    b.call('update',id=2,version=1,minutes=45,priority='high')
    a.reject('update',id=2,version=1,minutes=25)
    assert c.call('get',id=2)['minutes']==45
    b.call('complete',id=2)
    a.call('complete',id=3)
    assert b.call('get',id=5)['blocked_by']==[4]
    c.call('complete',id=4)
    b.call('complete',id=5)
    assert not a.call('list')['effort']
    a.call('reopen',id=1)
    assert c.call('get',id=5)['blocked_by']==[3]
    assert b.call('get',id=4)['status']=='done'
    path=Path(tmp)/'board.json'
    path.write_text(json.dumps(dict(members=[dict(id='x',username='tester')],cards=[
        dict(id='card',name='Mine',idMembers=['x']),dict(id='no',name='Other',idMembers=['y'])])))
    for added in [[6],[]]:
        assert json.loads(subprocess.check_output([command,'import',str(path),'--member','tester']))['added']==added
    assert c.call('get',id=6)['title']=='Mine'
    a.reject('remove',id=1)
    b.reject('remove',id=4)
    assert b.call('get',id=5)['needs']==[3,4]
    a.reject('remove',id=6,version=True)
    c.call('update',id=6,planned_for='today')
    b.reject('remove',id=6,version=1)
    assert a.call('remove',id=6,version=2)=={'removed':6}
    b.reject('get',id=6)
    b.reject('remove',id=6)
    assert not c.call('list',planned_for='today')['tasks']
    assert json.loads(subprocess.check_output([command,'import',str(path),'--member','tester']))['added']==[7]
    assert json.loads(subprocess.check_output([command,'remove','7','--version','1']))=={'removed':7}
    assert a.call('add',title='Current work')['id']==8
    a.call('claim',id=8)
    b.reject('remove',id=8)
    a.call('remove',id=8)
    def remove(client):
        try:
            return client.call('remove',id=5)
        except ValueError:
            return None
    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(remove,(a,b)))
    assert results.count({'removed':5})==1 and results.count(None)==1
    for number in (4,3,2,1):
        c.call('remove',id=number)
    assert b.call('list')=={'tasks':[], 'effort':0, 'estimate':0}
    assert c.call('add',title='New plan')['id']==9
    print('Three MCP clients, concurrent claims and removal, dependency rules, estimates, conflicts, CLI and Trello import passed.')

