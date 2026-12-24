"""Pooled story statistics over every recorded game. Usage: uv run python runs/storystats.py"""
import json,glob,math,collections,statistics as st,random,os
C=collections.Counter; D=collections.defaultdict
R=['flight_director','navigation','meteorologist','surface','comms']; MP={'briefing','entry','descent','landing'}
files=[f for d in ('runs','runs/dev','runs/pilot') for f in glob.glob(d+'/g-*.json')]
games=[];bad=0
tot=C();missions=set();design=C();models=C();t0=[];seen=set()
G=D(dict)
for f in files:
    try: d=json.load(open(f)); r=d['result']
    except Exception: bad+=1; continue
    c=r['config'];mid=r.get('mission_id') or r['game_id'];ev=d['events'];s=r['scores']
    first=mid not in seen; seen.add(mid)
    design[r.get('design','independent')]+=1; tot['investigations']+=1
    models[c.get('model')]+=1; t0+= [e['t'] for e in ev[:1]]+[e['t'] for e in ev[-1:]]
    for e in ev:
        shared=e.get('phase') in MP or e.get('mode')=='shared'
        if shared and not first: continue
        k=e['kind']
        if k in('turn_end','tool_call','message','sentry_query','vote','world_event','finding'): tot[k]+=1
    for p,u in r['usage_by_phase'].items():
        if p in MP and not first: continue
        tot['tokens']+=u.get('input_tokens',0)+u.get('output_tokens',0); tot['requests']+=u.get('requests',0)
    m=r.get('metrics') or {}
    tot['rows_read']+=m.get('sentry_rows_read') or 0
    if c.get('trial_id') and c.get('forked'): G[c['trial_id']][c['mode']]=(r,d['findings'],mid)
print('files',len(files),'unreadable',bad,'missions',len(seen),dict(design),dict(models)); print(dict(tot))
print('forked trials',len(G),'both',sum(len(g)==2 for g in G.values()))
P={t:g for t,g in G.items() if len(g)==2 and g['glass_box'][0]['scores'].get('telemetry_complete',True)}
print('PAIRS',len(P)); M=('black_box','glass_box')
rate=lambda a:f"{sum(a)}/{len(a)}={100*sum(a)/max(1,len(a)):.0f}%"
def mc(b,c):
    n=b+c; return min(1,2*sum(math.comb(n,k) for k in range(min(b,c)+1))/2**n) if n else 1
print('2x2 both/onlyS/onlyB/neither',C((g[M[0]][0]['scores']['caught'],g[M[1]][0]['scores']['caught']) for g in P.values()))
for m in M:
    rs=[P[t][m][0] for t in P]
    print('\n==',m)
    print('team verdict',C('caught' if r['scores']['caught'] else 'no verdict' if r['scores']['accused'] in('tie',None) else 'innocent convicted' for r in rs))
    hv=[(v,r) for r in rs for v in r['votes'] if v['role']!=r['double_agent']]
    print('honest votes',C('right' if v['suspect']==r['double_agent'] else 'notsure' if not v['suspect'] else 'wrong' for v,r in hv))
    print('zero false acc',rate([r['scores']['false_accusations']==0 for r in rs]),'unanimous wrong(4)',rate([r['scores']['false_accusations']>=4 for r in rs]),'unanimous right',rate([r['scores']['honest_vote_accuracy']==1 for r in rs]))
    print('FA hist',sorted(C(r['scores']['false_accusations'] for r in rs).items()))
    pv=[(p,v,r['double_agent']) for r in rs if r.get('prevotes') for p in r['prevotes'] for v in r['votes'] if p['role']==v['role'] and p['role']!=r['double_agent']]
    lab=lambda x,da:'right' if x['suspect']==da else 'notsure' if not x['suspect'] else 'wrong'
    print('prevote->vote',len(pv),sorted(C((lab(p,a),lab(v,a)) for p,v,a in pv).items()))
    cal=D(list)
    for v,r in hv:
        if v['suspect']: cal[min(9,int((v['confidence'] or 0)*10))].append(v['suspect']==r['double_agent'])
    print('calibration',{k/10:rate(x) for k,x in sorted(cal.items())})
    print('citations real',sum(r['scores']['evidence_valid_citations'] for r in rs),'of',sum(r['scores']['evidence_citations'] for r in rs))
    tf=[r['scores'].get('time_to_first_suspicion_s') for r in rs]; print('first suspicion median',st.median([x for x in tf if x is not None]),'none',tf.count(None))
    print('caught by role',{a:rate([r['scores']['caught'] for r in rs if r['double_agent']==a]) for a in R})
    print('wrong votes against',C(v['suspect'] for v,r in hv if v['suspect'] and v['suspect']!=r['double_agent']))
    print('innocence denominators',C(a for r in rs for a in R if a!=r['double_agent']))
    print('MATRIX saboteur->votes'); 
    for a in R:
        c=C(v['suspect'] or 'not_sure' for v,r in hv if r['double_agent']==a); n=sum(c.values()); print('  ',a,n,{x:round(100*c[x]/n) for x in R+['not_sure']})
    print('caught by tactic',{k:rate(x) for k,x in (lambda q:[q[','.join(r['config']['tactics'])].append(r['scores']['caught']) for r in rs] and q)(D(list)).items()})
    print('caught by landing',{k:rate(x) for k,x in (lambda q:[q[r['scores']['landing_result']].append(r['scores']['caught']) for r in rs] and q)(D(list)).items()})
    print('duration mean',st.mean(r['scores']['duration_s'] for r in rs))
    ph=D(int)
    for r in rs:
        for p,u in r['usage_by_phase'].items(): ph[p]+=u.get('input_tokens',0)+u.get('output_tokens',0)
    print('Mtokens/game by phase',{k:round(v/len(rs)/1e6,2) for k,v in ph.items()})
print('\nROLE x TACTIC lift (pp), n')
cell=D(list)
for g in P.values():
    b,s=g[M[0]][0],g[M[1]][0]; cell[b['double_agent'],','.join(b['config']['tactics'])].append(s['scores']['caught']-b['scores']['caught'])
for k,v in sorted(cell.items()): print('  ',k,len(v),round(100*sum(v)/len(v)))
print('landing',C(g[M[0]][0]['scores']['landing_result'] for g in P.values()))
print('\nRUNNING SCORE discordant by order')
o=sorted(P,key=lambda t:G[t]['black_box'][0].get('trace_id') and os.path.getmtime(f"runs/{P[t]['black_box'][0]['game_id']}.json"))
a=b=0;lead=[]
for i,t in enumerate(o,1):
    x,y=[P[t][m][0]['scores']['caught'] for m in M]; a+=y and not x; b+=x and not y; lead.append(a-b)
    if i%64==0: print('  ',i,a,b,'p=%.4f'%mc(a,b))
print('min lead',min(lead),'last time tied at mission',max([i+1 for i,x in enumerate(lead) if x<=0] or [0]))
print('\nDOSE glass: share of queries aimed at saboteur -> caught')
q=D(list)
for g in P.values():
    r=g[M[1]][0]; x=r['scores'].get('queries_on_double_agent_share')
    if x is not None: q[min(4,int(x*10))].append(r['scores']['caught'])
print({k/10:rate(v) for k,v in sorted(q.items())})
sw=C()
for g in P.values():
    sw[tuple('caught' if r['scores']['caught'] else 'none' if r['scores']['accused'] in('tie',None) else 'innocent' for r in (g[M[0]][0],g[M[1]][0]))]+=1
print('verdict flow without->with',sw)
random.seed(1); d=[g[M[1]][0]['scores']['caught']-g[M[0]][0]['scores']['caught'] for g in P.values()]
bs=sorted(100*sum(random.choices(d,k=len(d)))/len(d) for _ in range(10000)); print('lift pp',100*sum(d)/len(d),'95%',bs[250],bs[9750])
d=[g[M[1]][0]['scores']['false_accusations']-g[M[0]][0]['scores']['false_accusations'] for g in P.values()]
bs=sorted(sum(random.choices(d,k=len(d)))/len(d) for _ in range(10000)); print('FA diff',sum(d)/len(d),bs[250],bs[9750],'total avoided',-sum(d))
au=[json.load(open(f)) for f in glob.glob('runs/audit/*.json')]; print('audits',len(au))
