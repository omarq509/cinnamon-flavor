"""Offline only. Bind approval to exact bytes, environment, revisions, expected state and audience."""
import json,hashlib,sys,re
def digest(item):
 return hashlib.sha256(json.dumps(item,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def check(cond,reason):
 if not cond: raise ValueError(reason)
def prepare(snapshot,artifact,ids,mode='promote'):
 check(mode in ('promote','rollback'),'mode')
 check(0<len(ids)<=50 and len(set(ids))==len(ids),'wave limit')
 check(set(artifact)=={'git','root','template','environment','schema_min','schema_max','assets','plans','worker','tested'},'manifest')
 check(artifact['environment']=='production' and artifact['tested'] is True,'unreviewed artifact')
 check(re.fullmatch('[a-f0-9]{40}',artifact['git']) and re.fullmatch('[a-f0-9]{32}|[a-f0-9-]{36}',artifact['worker']),'identity')
 assets=artifact['assets']
 check({'index.html','admin/index.html','track.html'}<=set(assets),'shell')
 check(all(re.fullmatch('[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)*',p) and '..' not in p and not re.search('preview|fixture|lab[.]js|config[.]js',p,re.I) and re.fullmatch('[a-f0-9]{64}',v) for p,v in assets.items()),'asset policy')
 check(digest(assets)==artifact['root'],'hash')
 changes=[]
 for k in sorted(ids):
  row=snapshot[k]
  check(row['service']=='shared-pilot' and row['status']=='live','routing')
  check(row['runtime_template']==row['template']==artifact['template'],'template mismatch')
  check(row['plan'] in artifact['plans'],'plan')
  check(artifact['schema_min']<=row['schema']<=artifact['schema_max'],'schema')
  check(row['current']!=artifact['root'],'duplicate')
  if mode=='rollback': check(row.get('previous')==artifact['root'],'unknown rollback')
  changes.append(dict(store=k,expected_revision=row['revision'],expected_root=row['current'],next_root=artifact['root']))
 payload={'mode':mode,'changes':changes,'manifest':digest(artifact),'executable':False}
 return {**payload,'review_digest':digest(payload)}
if __name__=='__main__':
 with open(sys.argv[1]) as f: print(json.dumps(prepare(**json.load(f)),indent=2))
