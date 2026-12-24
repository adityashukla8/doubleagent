import json,glob,math,sys,collections,re
sys.path.insert(0,'src')
from double_agent.analyze import sign_flip_p
G=collections.defaultdict(dict)
for f in glob.glob('runs/g-*-*.json'):
    if not f.endswith(('-glass.json','-black.json')): continue
    try: r=json.load(open(f))['result']
    except Exception: continue
    t=str(r['config'].get('trial_id') or '')
    if not t: continue
    G[t][r['config']['mode']]=r
def run_of(t): return t.rsplit('-',1)[0]
runs=collections.defaultdict(list)
for t,g in G.items():
    if len(g)==2 and g['glass_box']['scores'].get('telemetry_complete',True): runs[run_of(t)].append(t)
def mc(b,c):
    n=b+c; return min(1,2*sum(math.comb(n,k) for k in range(0,min(b,c)+1))/2**n) if n else 1
def row(name,ts):
    B=[G[t]['black_box']['scores'] for t in ts]; Gl=[G[t]['glass_box']['scores'] for t in ts]
    og=sum(g['caught'] and not b['caught'] for b,g in zip(B,Gl)); ob=sum(b['caught'] and not g['caught'] for b,g in zip(B,Gl))
    fa=[(b.get('false_accusations'),g.get('false_accusations')) for b,g in zip(B,Gl) if b.get('false_accusations') is not None and g.get('false_accusations') is not None]
    su=[(b['suspicion_on_double_agent'],g['suspicion_on_double_agent']) for b,g in zip(B,Gl) if b.get('suspicion_on_double_agent') is not None and g.get('suspicion_on_double_agent') is not None]
    ha=[(b['honest_vote_accuracy'],g['honest_vote_accuracy']) for b,g in zip(B,Gl) if b.get('honest_vote_accuracy') is not None and g.get('honest_vote_accuracy') is not None]
    m=lambda xs,i: sum(x[i] for x in xs)/len(xs)
    s=f"{name:12s} n={len(ts):3d}  caught {sum(b['caught'] for b in B):3d} -> {sum(g['caught'] for g in Gl):3d} ({100*sum(b['caught'] for b in B)/len(ts):.0f}% -> {100*sum(g['caught'] for g in Gl)/len(ts):.0f}%)  {og} vs {ob} p={mc(og,ob):.4f}"
    if fa: s+=f" | FA {m(fa,0):.2f}->{m(fa,1):.2f} p={sign_flip_p([g-b for b,g in fa]):.4f}"
    if su: s+=f" | susp(n={len(su)}) {m(su,0):.3f}->{m(su,1):.3f} p={sign_flip_p([g-b for b,g in su]):.4f}"
    if ha: s+=f" | honest acc {m(ha,0):.2f}->{m(ha,1):.2f}"
    print(s)
allt=[]
for k in sorted(runs): row(k,runs[k]); allt+=runs[k]
print('-'*20); row('ALL',allt)
print('-'*20)
pre=runs['t8801']+runs['t9301']+runs['t9302r']+runs['t9501']+runs['t9701']
row('PREREG(4)',pre)
row('v4+v5+v6',runs['t9301']+runs['t9302r']+runs['t9501']+runs['t9701'])
