import ctypes as C, json, os, pathlib, random, statistics, subprocess, sys, time
from array import array
ROOT = pathlib.Path(__file__).resolve().parent
LIMIT = 100_000

def extract():
    source=(ROOT/'../../packages/desktop/core/src/read_updates.rs').resolve().read_text()
    structs=source[source.index('#[derive(Default, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]'):source.index('fn load(')]
    structs=structs.replace(', Serialize, Deserialize','').replace('#[serde(deny_unknown_fields)]\n','')
    chapter=source[source.index('#[derive(Clone, Debug)]\nstruct Chapter'):source.index('fn positive(')]
    reconcile=source[source.index('fn reconcile('):source.index('fn rows(')]
    (ROOT/'actual-reconcile.rs').write_text(structs+chapter+reconcile)
    print('Extracted exact public source reconcile/validate plus data types; removed serialization derives only.')

def fixture(n,seed=1729):
    rng=random.Random(seed)
    rows=[]
    for i in range(1,n+1):
        title=(i-1)//113+1
        # Mix known, pending, missing, read, and genuinely unseen chapters.
        f=rng.choice([1,3,4,5,7,12,13,15])
        if title % 7==0: f=rng.choice([4,12]) # previously empty/first scan
        rows.append((title,i,f))
    return rows

class Case:
    def __init__(self,rows):
        self.rows=rows
        self.n=len(rows)
        self.flat=array('I',(x for row in rows for x in row))
        self.input=(C.c_uint32*max(1,len(self.flat)))()
        if self.flat: C.memmove(self.input,self.flat.buffer_info()[0],len(self.flat)*4)
        self.out=(C.c_uint8*max(1,self.n))()
        self.order=(C.c_uint32*max(1,self.n))()
    def args(self,suppress):
        return self.input,len(self.flat),suppress,self.out,self.n

def open_dll(name):
    dll=C.CDLL(str(ROOT/(name+'.dll')))
    dll.tsugi_reconcile.argtypes=[C.POINTER(C.c_uint32),C.c_size_t,C.c_uint32,C.POINTER(C.c_uint8),C.c_size_t]
    dll.tsugi_reconcile.restype=C.c_int32
    if name=='blood':
        dll.blood_last_trap_code.restype=C.c_uint32
    else:
        dll.tsugi_actual_reference.argtypes=dll.tsugi_reconcile.argtypes+[C.POINTER(C.c_uint32)]
        dll.tsugi_actual_reference.restype=C.c_int32
    return dll

def call(dll,name,case,suppress):
    code=dll.tsugi_reconcile(*case.args(suppress))
    if name=='blood' and dll.blood_last_trap_code()!=0: raise AssertionError('Blood trap')
    return code

def fetched(i): return (2**63-1)-5 if i%17==0 else i%31-10

def oracle(rows,suppress):
    observed={t for t,c,f in rows if f&1}
    vals=bytes(3 if f&4 and not f&8 and (f&2 or (t in observed and not suppress and not f&1)) else 1 for t,c,f in rows)
    order=sorted([r[1] for r,b in zip(rows,vals) if b&2],key=lambda c:(fetched(c),c),reverse=True)
    return vals,order

def proof(dlls,rows,suppress):
    case=Case(rows); expected,order=oracle(rows,suppress)
    for name,dll in dlls.items():
        assert call(dll,name,case,suppress)==1
        assert bytes(case.out[:case.n])==expected,(name,case.n)
        actual_order=sorted([r[1] for r,b in zip(rows,case.out[:case.n]) if b&2],key=lambda c:(fetched(c),c),reverse=True)
        assert actual_order==order
    rust=dlls['rust']
    count=rust.tsugi_actual_reference(*case.args(suppress),case.order)
    assert count==len(order) and list(case.order[:count])==order and bytes(case.out[:case.n])==expected,('actual source',case.n)

def invalid(dlls,rows,suppress=0):
    case=Case(rows)
    for name,dll in dlls.items():
        assert call(dll,name,case,suppress)==-1,(name,'invalid accepted')
    assert dlls['rust'].tsugi_actual_reference(*case.args(suppress),case.order)==-1

def stats(ns):
    xs=sorted(ns); return {'p50_ms':round(statistics.median(xs)/1e6,4),'p95_ms':round(xs[int(.95*(len(xs)-1))]/1e6,4),'min_ms':round(xs[0]/1e6,4),'max_ms':round(xs[-1]/1e6,4)}
def peak_working_set():
    class PMC(C.Structure):
        _fields_=[('cb',C.c_uint32),('faults',C.c_uint32)]+[(s,C.c_size_t) for s in ('peak','current','q_peak_paged','q_paged','q_peak_nonpaged','q_nonpaged','pagefile','peak_pagefile')]
    p=PMC(); p.cb=C.sizeof(p)
    C.windll.kernel32.GetCurrentProcess.restype=C.c_void_p
    C.windll.psapi.GetProcessMemoryInfo.argtypes=[C.c_void_p,C.POINTER(PMC),C.c_uint32]
    if not C.windll.psapi.GetProcessMemoryInfo(C.windll.kernel32.GetCurrentProcess(),C.byref(p),p.cb): raise OSError('memory counters')
    return p.peak

def cold(name,n):
    t=time.perf_counter_ns(); dll=open_dll(name); after_load=time.perf_counter_ns()
    case=Case(fixture(n)); after_pack=time.perf_counter_ns()
    assert call(dll,name,case,0)==1
    assert bytes(case.out[:case.n])==oracle(case.rows,0)[0]
    print(json.dumps({'name':name,'load_ms':(after_load-t)/1e6,'fixture_and_pack_ms':(after_pack-after_load)/1e6,'kernel_and_verification_ms':(time.perf_counter_ns()-after_pack)/1e6,'peak_working_set_bytes':peak_working_set()}))

def main():
    dlls={name:open_dll(name) for name in ('rust','blood')}
    # Exact current title batch semantics: known but missing, newly seen,
    # first scan, suppress import, old pending surviving, read->unread.
    for rows in [[],[(1,1,4)],[(1,1,1),(1,2,4)],[(1,1,5),(1,2,7),(1,3,12),(1,4,4),(2,5,4)],[(1,1,1),(1,2,3),(1,3,13),(2,4,4)],[(1,1,15),(1,2,4)]]:
        for suppress in (0,1): proof(dlls,rows,suppress)
    for rows in [[(0,1,4)],[(1,0,4)],[(1,1,0)],[(1,1,16)],[(1,1,2)],[(1,1,9)],[(1,1,4),(1,1,5)],[(1,2,4),(1,1,4)],[(2,1,4),(1,2,4)],[(1,1,8)]]:
        invalid(dlls,rows)
    invalid(dlls,[(1,1,4)],2)
    invalid(dlls,fixture(100001))
    for n in (1000,10000,100000):
        rows=fixture(n); proof(dlls,rows,0); proof(dlls,rows,1)
        case=Case(rows)
        for _ in range(5):
            for name,dll in dlls.items(): assert call(dll,name,case,0)==1
        wall={name:[] for name in dlls}; cpu={name:[] for name in dlls}
        for i in range(30):
            for name in (('rust','blood') if i%2==0 else ('blood','rust')):
                a=time.perf_counter_ns(); b=time.process_time_ns()
                assert call(dlls[name],name,case,0)==1
                cpu[name].append(time.process_time_ns()-b); wall[name].append(time.perf_counter_ns()-a)
        ref=[]
        for _ in range(5):
            a=time.perf_counter_ns(); assert dlls['rust'].tsugi_actual_reference(*case.args(0),case.order)>=0
            ref.append(time.perf_counter_ns()-a)
        print(json.dumps({'n':n,'shared_flat_kernel':{name:{'wall':stats(wall[name]),'cpu':stats(cpu[name])} for name in dlls},'actual_rust_reconcile_plus_map_construction_projection_5_iterations':stats(ref)}),flush=True)
        # Separate complete cold host process, marshalled arrays, verification.
        for name in dlls:
            runs=[]; memory=[]
            for _ in range(3):
                a=time.perf_counter_ns(); p=subprocess.run([sys.executable,__file__,'--cold',name,str(n)],text=True,capture_output=True,check=True)
                runs.append(time.perf_counter_ns()-a); memory.append(json.loads(p.stdout))
            print(json.dumps({'n':n,'cold_host':name,'wall':stats(runs),'details':memory}),flush=True)
    print('All exact-output, actual Rust source, sorted pending order and malformed fixtures passed.')
if __name__=='__main__':
    if sys.argv[1:]==['--extract']: extract()
    elif len(sys.argv)>1 and sys.argv[1]=='--cold': cold(sys.argv[2],int(sys.argv[3]))
    else: main()
