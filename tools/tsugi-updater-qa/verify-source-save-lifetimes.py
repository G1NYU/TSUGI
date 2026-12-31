"""QA-only verifier for real native WMI process instances; never executes a process.
Start/stop event times and CIM creation times are Windows FILETIME 100ns UTC.
Allow bounded timestamp skew only when exactly one lifetime matches the PID,
name, parent and creation; never join by PID alone."""
import collections
import json
from pathlib import Path
import sys

SKEW = 20_000_000  # 2 seconds maximum native trace delivery/creation skew; unique interval required.
CREATION_ROUNDING = 10  # one microsecond, CIM datetime representation vs Process.StartTime FILETIME.

def need(condition, message):
    if not condition:
        raise ValueError(message)

def canonical(rows, fields):
    seen = set()
    for r in rows:
        key = tuple(r[k] for k in fields)
        if key not in seen:
            seen.add(key)
            yield r

def path_eq(a, b):
    return str(a).replace('/', '\\').casefold() == str(b).replace('/', '\\').casefold()

def reconstruct(raw):
    need(raw['exit_witness']=='retained_exact_kernel_handle_FILETIME_and_signal','Missing native exit witness method')
    barrier=raw['postinstall_barrier']
    need(barrier['result']=='armed' and barrier['install_worker_signaled'] is True and barrier['install_worker_exit']==0 and not barrier['live_before_source'] and barrier['continuous_firewall_rules']>=6,'Missing verified post-install vacant baseline / continuous firewall')
    need(0<barrier['install_worker_created_tick']<barrier['install_worker_exit_tick']<=barrier['baseline_tick']<=barrier['observer_armed_tick']<raw['worker']['created'],'Post-install observer armed before verified install worker exit or after source worker launch')
    starts = list(canonical(raw['starts'], ('pid','parent','name','tick')))
    stops = list(canonical(raw['stops'], ('pid','name','tick')))
    samples = raw['sampled']
    need(all(e['tick']>=barrier['observer_armed_tick'] for e in starts) and all(s['created_tick']>=barrier['observer_armed_tick'] for s in samples),'Historical installer or pre-arm process included in source scope')
    bypid = collections.defaultdict(list)
    matched = {}
    intervals = []
    # Exact retained kernel handle creation+exit is the authoritative lifetime.
    # WMI start is mandatory corroboration; its delivery timestamp can lag
    # actual creation (observed up to 1.367s). Never infer exit from silence.
    for s in samples:
        need(type(s['handle_created_tick']) is int and s['handle_created_tick']>0 and abs(s['handle_created_tick']-s['created_tick'])<=CREATION_ROUNDING,'Missing or mismatched native handle creation witness')
        need(s['handle_signaled'] is True and type(s['handle_exit_tick']) is int and s['handle_created_tick']<s['handle_exit_tick']<=raw['final_tick'],'Unreaped, unknown or post-final native handle exit')
        need(s['created_tick']<=s['first_tick']<=s['last_tick']<=s['handle_exit_tick']+SKEW,'Sample outside exact native lifetime')
        candidates=[e for e in starts if e['pid']==s['pid'] and e['parent']==s['parent'] and e['name'].casefold()==s['name'].casefold() and abs(e['tick']-s['handle_created_tick'])<=SKEW]
        need(len(candidates)==1,f'Missing/ambiguous native WMI start for exact PID creation {s["pid"]}')
        e=candidates[0];event_key=(e['pid'],e['tick'])
        need(event_key not in matched,'One WMI start matched multiple native process instances')
        matched[event_key]=s
        r={'pid':s['pid'],'parent':s['parent'],'name':s['name'],'tick':s['handle_created_tick'],'end':s['handle_exit_tick'],'wmi_start_tick':e['tick']}
        intervals.append(r);bypid[r['pid']].append(r)
    need(len(matched)==len(starts),'Unobserved process start without exact retained kernel handle')
    for pid, rows in bypid.items():
        rows.sort(key=lambda r:r['tick'])
        for a,b in zip(rows,rows[1:]):
            need(a['tick']<b['tick'] and a['end']<b['tick'],f'Overlapping or ambiguous native PID lifetimes {pid}')
    # A WMI stop, when delivered, must agree with the actual signaled handle
    # exit; zero WMI stops is not a fabricated end. Exact handle exit mandatory.
    used_stops=set()
    for stop in stops:
        candidates=[r for r in bypid.get(stop['pid'],[]) if r['name'].casefold()==stop['name'].casefold() and abs(r['end']-stop['tick'])<=SKEW]
        need(len(candidates)==1,'WMI stop disagrees with exact native handle exit')
        key=(candidates[0]['pid'],candidates[0]['tick'])
        need(key not in used_stops,'Ambiguous multiple nonidentical WMI stops for process instance')
        used_stops.add(key)
    root_matches=[r for r in intervals if r['pid']==raw['worker']['pid'] and abs(r['tick']-raw['worker']['created'])<=CREATION_ROUNDING and r['name'].casefold()=='pwsh.exe']
    need(len(root_matches)==1,'Missing or ambiguous exact standard worker native lifetime')
    root=root_matches[0];root['owned']=True
    by_instance={(r['pid'],r['tick']):r for r in intervals}
    need(len(by_instance)==len(intervals),'Duplicate native creation identity')
    for r in sorted(intervals,key=lambda r:r['tick']):
        if r is root:continue
        parents=[p for p in bypid.get(r['parent'],[]) if p['tick']<r['tick']<p['end'] and p.get('owned')]
        need(len(parents)<=1,'Ambiguous simultaneously live owned parent')
        if parents:
            r['owned']=True
            r['owner']=(parents[0]['pid'],parents[0]['tick'])
    owned=[r for r in intervals if r.get('owned')]
    # Existing direct CIM scope cannot disappear from reconstructed ancestry.
    matched_instances={}
    for r in intervals:
        s=matched[(r['pid'],r['wmi_start_tick'])]
        need(not s['scope_owned'] or r.get('owned'),'Live rooted sample cannot be silently discarded by trace ancestry')
        if r.get('owned'):
            need(s['classification'] not in ('forbidden','unverified'),'Unexpected owned live runtime')
            matched_instances[(r['pid'],r['tick'])]=s
    matched=matched_instances
    root_sample=matched.get((root['pid'],root['tick']))
    need(root_sample and abs(root_sample['created_tick']-raw['worker']['created'])<=CREATION_ROUNDING,'Exact worker creation mismatch')
    java=[]
    apps=[]
    for r in owned:
        key=(r['pid'],r['tick'])
        name=r['name'].casefold()
        if name in ('java.exe','javaw.exe'):
            s=matched.get(key)
            need(s and s['classification']=='inventory' and path_eq(s['path'],raw['expected_java']) and s['hash_verified'] is True,'Unwitnessed or unexpected owned Java lifetime')
            java.append(r)
        elif name=='tsugi.exe':
            s=matched.get(key)
            need(s and s['classification']=='app' and path_eq(s['path'],raw['expected_exe']),'Unwitnessed actual app lifetime')
            apps.append(r)
        elif any(x in name for x in ('suwayomi','mihon','redosession')):
            raise ValueError('Unexpected owned legacy/session executable')
    phases=raw['phases']
    need([p['phase'] for p in phases]==['add','remove','survivor'],'Missing actual phase order')
    selected_apps=[]
    for phase in phases:
        launch=phase['launch']
        matches=[r for r in apps if r['pid']==launch['app_pid'] and abs(r['tick']-launch['app_created_tick'])<=SKEW]
        need(len(matches)==1,'Missing/ambiguous exact HWND app lifetime')
        app=matches[0]
        key=(app['pid'],app['tick'])
        need(abs(matched[key]['created_tick']-launch['app_created_tick'])<=CREATION_ROUNDING,'Actual HWND creation witness differs from sampled instance')
        need(key not in selected_apps and phase['graceful_hwnd_close'] is True and phase['inventory_reaped_before_close'] is True and phase['inventory_reaped_after_close'] is True,'Missing exact app close/reap')
        if selected_apps:need(by_instance[selected_apps[-1]]['end']<app['tick'],'App phases overlap')
        selected_apps.append(key)
        javas=[r for r in java if r.get('owner')==key]
        need(javas and all(r['end']<app['end'] for r in javas),'Unwitnessed or unreaped per-phase passive inventory')
        cdp=raw['cdp'][phase['phase']]
        need(cdp['loopback_only'] is True and cdp['port']==launch['port'] and cdp['listeners'],'Missing exact loopback CDP witness')
        for listener in cdp['listeners']:
            candidates=[r for r in owned if r['pid']==listener['pid'] and abs(r['tick']-listener['created_tick'])<=SKEW and r['name'].casefold()=='msedgewebview2.exe']
            need(len(candidates)==1,'Missing/ambiguous CDP owner lifetime')
            web=candidates[0];ws=matched.get((web['pid'],web['tick']))
            need(ws and abs(ws['created_tick']-listener['created_tick'])<=CREATION_ROUNDING and ws['classification']=='webview' and any(path_eq(ws['path'],p) for p in raw['expected_webviews']) and web['tick']-SKEW<=cdp['tick']<=web['end']+SKEW and app['tick']<=cdp['tick']<app['end'],'CDP listener not exact app lifetime')
            current=web
            while current.get('owner') and current.get('owner')!=key: current=by_instance[current['owner']]
            need(current.get('owner')==key,'CDP listener is not owned by exact phase app')
    need(len(apps)==3 and len(selected_apps)==3 and all(r.get('owner') in selected_apps for r in java),'Unexpected app/Java phase')
    need(not raw['live_owned_after_worker'],'Owned processes remain after actual worker')
    return {'result':'pass','inventory_count':len(java),'actual_owned_lifetimes':owned,'native_exit_witness_count':len(intervals),'wmi_stop_count':len(stops),'exit_witness':raw['exit_witness'],'sampled':raw['sampled'],'cdp':raw['cdp'],'actual_sample_count':raw['actual_sample_count'],'actual_max_sample_gap_ms':raw['actual_max_sample_gap_ms'],'interval_target_ms':100}

def self_test():
    from copy import deepcopy
    T=10_000_000
    raw={'worker':{'pid':1,'created':10*T},'expected_exe':'C:/lab/Tsugi.exe','expected_java':'C:/lab/java.exe','expected_webviews':['C:/wv/msedgewebview2.exe'],'starts':[],'stops':[],'sampled':[],'phases':[],'cdp':{},'final_tick':100*T,'live_owned_after_worker':[],'actual_sample_count':30,'actual_max_sample_gap_ms':200,'exit_witness':'retained_exact_kernel_handle_FILETIME_and_signal'}
    def add(pid,parent,name,t,end,cls,path):
        raw['starts'].append({'pid':pid,'parent':parent,'name':name,'tick':t*T});raw['stops'].append({'pid':pid,'name':name,'tick':end*T})
        raw['sampled'].append({'pid':pid,'parent':parent,'name':name,'created_tick':t*T,'first_tick':(t+1)*T,'last_tick':(end-1)*T,'path':path,'classification':cls,'scope_owned':True,'hash_verified':cls=='inventory','handle_created_tick':t*T,'handle_exit_tick':end*T,'handle_signaled':True})
    raw['postinstall_barrier']={'result':'armed','install_worker_signaled':True,'install_worker_exit':0,'live_before_source':[],'continuous_firewall_rules':6,'install_worker_created_tick':T,'install_worker_exit_tick':4*T,'baseline_tick':5*T,'observer_armed_tick':6*T}
    add(1,99,'pwsh.exe',10,95,'other','pwsh.exe')
    for phase,pid,t in [('add',2,20),('remove',3,40),('survivor',4,60)]:
        add(pid,1,'Tsugi.exe',t,t+15,'app','C:/lab/Tsugi.exe')
        # Real numerical PID is reused in three non-overlapping passive Java lifetimes.
        add(5,pid,'java.exe',t+1,t+4,'inventory','C:/lab/java.exe')
        add(6,pid,'msedgewebview2.exe',t+2,t+14,'webview','C:/wv/msedgewebview2.exe')
        raw['phases'].append({'phase':phase,'launch':{'app_pid':pid,'app_created_tick':t*T,'port':4200+pid},'graceful_hwnd_close':True,'inventory_reaped_before_close':True,'inventory_reaped_after_close':True})
        raw['cdp'][phase]={'port':4200+pid,'loopback_only':True,'tick':(t+3)*T,'listeners':[{'pid':6,'created_tick':(t+2)*T}]}
    need(reconstruct(raw)['inventory_count']==3,'Sequential reuse should pass')
    absent=deepcopy(raw);absent['stops']=[];need(reconstruct(absent)['inventory_count']==3,'Exact signaled handle exits must work without unavailable WMI stops')
    same=deepcopy(raw);same['starts'].append(same['starts'][2].copy());need(reconstruct(same)['inventory_count']==3,'Exact duplicate event should be safely deduplicated')
    unrelated=deepcopy(raw)
    unrelated['starts'].append({'pid':5,'parent':999,'name':'other.exe','tick':80*T})
    unrelated['stops'].append({'pid':5,'name':'other.exe','tick':83*T})
    unrelated['sampled'].append({'pid':5,'parent':999,'name':'other.exe','created_tick':80*T,'first_tick':81*T,'last_tick':82*T,'path':'other.exe','classification':'other','scope_owned':False,'hash_verified':False,'handle_created_tick':80*T,'handle_exit_tick':83*T,'handle_signaled':True})
    need(reconstruct(unrelated)['inventory_count']==3,'Unrelated later reuse must not be assigned to old owner')
    negative=[]
    bad=deepcopy(raw);bad['starts'].append({'pid':5,'parent':2,'name':'java.exe','tick':22*T});negative.append(bad)
    bad=deepcopy(raw);bad['sampled']=[s for s in bad['sampled'] if not (s['pid']==5 and s['parent']==3)];negative.append(bad)
    bad=deepcopy(raw);bad['sampled'][2]['handle_exit_tick']=0;negative.append(bad)
    bad=deepcopy(raw);bad['sampled'][2]['classification']='forbidden';negative.append(bad)
    bad=deepcopy(raw);bad['sampled'][-1]['handle_exit_tick']=101*T;negative.append(bad)
    bad=deepcopy(raw);bad['live_owned_after_worker']=[5];negative.append(bad)
    bad=deepcopy(raw);bad['cdp']['remove']['listeners'][0]['created_tick']=22*T;negative.append(bad)
    bad=deepcopy(unrelated);bad['sampled'][-1]['scope_owned']=True;negative.append(bad)
    bad=deepcopy(raw);bad['phases'][1]['launch']['app_created_tick']+=1000;negative.append(bad)
    bad=deepcopy(raw);bad['sampled'][2]['handle_signaled']=False;negative.append(bad)
    bad=deepcopy(raw);bad['sampled'][2]['handle_created_tick']+=1000;negative.append(bad)
    bad=deepcopy(raw);bad['stops'][-1]['tick']=101*T;negative.append(bad)
    bad=deepcopy(raw);bad['sampled'][2]['handle_exit_tick']=45*T;negative.append(bad)
    bad=deepcopy(raw);bad['postinstall_barrier']['live_before_source']=[123];negative.append(bad)
    bad=deepcopy(raw);bad['postinstall_barrier']['install_worker_signaled']=False;negative.append(bad)
    bad=deepcopy(raw);bad['postinstall_barrier']['install_worker_exit_tick']=7*T;negative.append(bad)
    bad=deepcopy(raw);bad['postinstall_barrier']['observer_armed_tick']=11*T;negative.append(bad)
    bad=deepcopy(raw);bad['postinstall_barrier']['continuous_firewall_rules']=0;negative.append(bad)
    bad=deepcopy(raw);bad['starts'].append({'pid':55,'parent':1,'name':'TsugiLauncher.exe','tick':5*T});negative.append(bad)
    for i,bad in enumerate(negative):
        try:reconstruct(bad)
        except ValueError:continue
        raise AssertionError(f'Unsafe synthetic case {i} accepted')
    print(f'PASS exact signaled native handle exits with absent WMI stops, sequential reuse, exact duplicate, verified post-install boundary, {len(negative)} unsafe cases rejected')

if __name__=='__main__':
    if sys.argv[1:]==['--self-test']:self_test()
    else:
        raw_path,out_path=map(Path,sys.argv[1:])
        result=reconstruct(json.loads(raw_path.read_text(encoding='utf-8-sig')))
        with out_path.open('x',encoding='utf-8') as f:json.dump(result,f,indent=2)
        print(f'PASS {result["inventory_count"]} fully witnessed passive inventory lifetimes and exact app/CDP instances')
