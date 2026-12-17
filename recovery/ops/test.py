from plan import prepare,digest
import sqlite3
assets={p:digest(p) for p in ['index.html','admin/index.html','track.html','menu.js']}
artifact=dict(git='a'*40,root=digest(assets),template='demo',environment='production',schema_min=1,schema_max=1,assets=assets,plans=['menu'],worker='b'*32,tested=True)
s={str(i):dict(service='shared-pilot',template='demo',runtime_template='demo',schema=1,status='live',current='c'*64,previous=None,revision=0,plan='menu') for i in range(1000)}
for changed in [dict(environment='preview'),dict(schema_min=2),dict(root='a'*64),dict(tested=False),dict(plans=[]),dict(assets={**assets,'.preview/app.js':'f'*64})]:
 try:prepare(s,{**artifact,**changed},['1'])
 except ValueError:continue
 raise AssertionError(changed)
db=sqlite3.connect(':memory:')
db.executescript('CREATE TABLE pointers(id text primary key,root text,rev int); CREATE TABLE receipts(key text primary key); CREATE TABLE orders(id text,amount int);')
db.executemany('INSERT INTO pointers VALUES(?,?,0)',[(k,v['current']) for k,v in s.items()])
db.executemany('INSERT INTO orders VALUES(?,7)',[(k,) for k in s]);db.commit()
def state(table):return digest(db.execute('select * from '+table+' order by id').fetchall())
def apply(plan,approved,fault=None):
 if plan['review_digest']!=approved or digest({k:v for k,v in plan.items() if k!='review_digest'})!=approved:raise ValueError('approval')
 with db:
  if not db.execute('insert or ignore into receipts values(?)',(approved,)).rowcount:return
  for i,row in enumerate(plan['changes']):
   if db.execute('update pointers set root=:next_root,rev=rev+1 where id=:store and rev=:expected_revision and root=:expected_root',row).rowcount!=1:raise ValueError('stale')
   if i==fault:raise ConnectionError()
p=prepare(s,artifact,['1','2','3']);approval=p['review_digest'];old=state('pointers');business=state('orders')
try:apply(p,approval,1)
except ConnectionError:pass
assert old==state('pointers') and db.execute('select count(*) from receipts').fetchone()[0]==0
apply(p,approval);apply(p,approval)
assert db.execute('select sum(rev) from pointers').fetchone()[0]==3
try:apply({**p,'changes':p['changes'][:1]},approval)
except ValueError:pass
else:raise AssertionError()
assert business==state('orders')
print('PASS SQLite transaction interruption, CAS, receipt replay, altered targets rejected, 1000 order rows unchanged')
prior_assets={k:digest('prior'+k) for k in assets}
prior={**artifact,'assets':prior_assets,'root':digest(prior_assets),'git':'f'*40}
s['4']['current']=prior['root']
db.execute("update pointers set root=? where id='4'",(prior['root'],));db.commit()
one=prepare(s,artifact,['4']);apply(one,one['review_digest'])
s['4'].update(current=artifact['root'],previous=prior['root'],revision=1)
back=prepare(s,prior,['4'],'rollback');apply(back,back['review_digest'])
assert db.execute("select root,rev from pointers where id='4'").fetchone()==(prior['root'],2)
assert business==state('orders')
print('PASS prior artifact restored, 2 pointer transitions, orders unchanged')
