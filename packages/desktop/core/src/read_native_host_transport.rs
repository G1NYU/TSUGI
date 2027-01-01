//! Shared bounded V2 pipe transport for the one native-owned Reader child.
//! Same exact protocol/Work as the accepted authored actor; no renderer access.
use std::{fs::File,io::{Read,Write},sync::{Arc,mpsc,atomic::{AtomicBool,Ordering}},thread,time::{Duration,Instant}};
pub(crate) use crate::read_source_broker::{CALLBACK_OP,MAX_CALLBACK_PAYLOAD};
#[path="read_native_host_broker_lab.rs"]
pub(crate) mod broker_lab;
use broker_lab::BrokerPlan;
pub(crate) const FAILED:&str="Native Reader host request failed.";
pub(crate) const UNREAPED:&str="Reader source did not confirm shutdown. Reopen Tsugi before using another source.";
fn authored_mode()->bool{
 #[cfg(feature="native-reader-contained-fixture")]
 {crate::read_native_host_lab::authored_mode()}
 #[cfg(not(feature="native-reader-contained-fixture"))]
 {false}
}
pub(crate) const VERSION:u8=2;
pub(crate) const JSON:u8=1;
pub(crate) const IMAGE:u8=2;
pub(crate) const REQUEST_MAX:usize=65536;
pub(crate) const JSON_MAX:usize=2*1024*1024;
pub(crate) const IMAGE_MAX:usize=24*1024*1024;
pub(crate) const HEADER:usize=19;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
#[repr(u8)]
pub(crate) enum Op {Inventory=1,Catalogue=2,Manga=3,Chapter=4,Page=5,Filters=7,Preferences=8,SetPreference=9,Cover=10,ResolveImage=11}
impl Op {
    fn kind(self)->u8 {if matches!(self,Self::Page|Self::Cover) {IMAGE}else{JSON}}
    fn limit(self)->usize {if matches!(self,Self::Page|Self::Cover) {IMAGE_MAX}else{JSON_MAX}}
}
pub(crate) struct Work {pub(crate) op:Op,pub(crate) seq:u64,pub(crate) src:i64,pub(crate) payload:Vec<u8>,pub(crate) broker:Option<BrokerPlan>,pub(crate) cancel:Arc<AtomicBool>,pub(crate) deadline:Instant}
pub(crate) fn exchange(w:Work,input:&mut impl Write,output:&mut impl Read)->Result<Vec<u8>,&'static str>{
    let scope=w.broker.as_ref().map(|plan|plan.begin(w.op,w.src,w.seq,w.deadline)).transpose()?;
    let length=18usize.checked_add(w.payload.len()).filter(|n|*n<=REQUEST_MAX).ok_or(FAILED)?;
    if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
    input.write_all(&(length as u32).to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&[VERSION,w.op as u8]).map_err(|_|FAILED)?;
    input.write_all(&w.seq.to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&w.src.to_be_bytes()).map_err(|_|FAILED)?;
    input.write_all(&w.payload).map_err(|_|FAILED)?;
    input.flush().map_err(|_|FAILED)?;
    loop{
        if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
        let mut prefix=[0;4];output.read_exact(&mut prefix).map_err(|_|FAILED)?;
        let size=u32::from_be_bytes(prefix) as usize;
        if size<=HEADER||size>(HEADER+w.op.limit()).max(MAX_CALLBACK_PAYLOAD){return Err(FAILED)}
        // Validate exact outer operation identity before allocating response or callback.
        let mut header=[0;HEADER];output.read_exact(&mut header).map_err(|_|FAILED)?;
        if header[0]!=VERSION||header[2..10]!=w.seq.to_be_bytes()||header[10..18]!=w.src.to_be_bytes(){return Err(FAILED)}
        if header[1]==CALLBACK_OP{
            let scope=scope.as_ref().ok_or(FAILED)?;
            if header[18]!=4||!(37..=MAX_CALLBACK_PAYLOAD).contains(&size){return Err(FAILED)}
            let mut frame=vec![0;size];frame[..HEADER].copy_from_slice(&header);
            output.read_exact(&mut frame[HEADER..]).map_err(|_|FAILED)?;
            // The core validates nested seq/op, exact route and current native binding,
            // then returns the complete length-prefixed reply. Never prefix it twice.
            let reply=scope.callback(&frame,&w.cancel)?;
            if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
            input.write_all(&reply).map_err(|_|FAILED)?;input.flush().map_err(|_|FAILED)?;
            continue;
        }
        if header[1]!=w.op as u8||header[18]!=w.op.kind()||size>HEADER+w.op.limit(){return Err(FAILED)}
        let mut bytes=vec![0;size-HEADER];output.read_exact(&mut bytes).map_err(|_|FAILED)?;
        if w.cancel.load(Ordering::Acquire)||Instant::now()>=w.deadline{return Err(FAILED)}
        return Ok(bytes)
    }
}

pub(crate) trait ChildControl {fn alive(&self)->bool;fn cancel(&self)->bool;fn close(&self)->bool;}
pub(crate) struct PipeHost<C:ChildControl> {
    child:Option<C>,
    errors:Option<thread::JoinHandle<()>>,
    tx:Option<mpsc::SyncSender<Work>>,
    rx:mpsc::Receiver<Result<Vec<u8>,&'static str>>,
    worker:Option<thread::JoinHandle<()>>,
    seq:u64,
    in_flight:Option<Arc<AtomicBool>>,
    reaped:Option<bool>,
    clean_finish:Arc<AtomicBool>,
}
impl<C:ChildControl> PipeHost<C> {
    pub(crate) fn from_pipes(child:C,input:File,output:File,stderr:File)->Result<Self,&'static str>{
        Self::from_pipes_with(child,input,output,stderr,0,|job,input,output|match job{
            Some(job)=>exchange(job,input,output),None=>Ok(vec![])
        })
    }
    // Same bounded one-owner lifecycle for the fixed Scancore NDJSON relay.
    // The alternate exchange owns its process-wide protocol sequence; no
    // renderer or source can select this worker.
    pub(crate) fn from_pipes_with(child:C,mut input:File,output:File,mut stderr:File,initial_seq:u64,
        mut exchange_work:impl FnMut(Option<Work>,&mut File,&mut std::io::BufReader<File>)->Result<Vec<u8>,&'static str>+Send+'static)->Result<Self,&'static str>{
        // Drain stderr in a separate worker; never log or accumulate child
        // text. Closing the exact owned Job breaks both transferred pipes.
        let errors=match thread::Builder::new().name("reader-host-stderr".into()).spawn(move||{
            let mut buffer=[0;4096];while let Ok(n)=stderr.read(&mut buffer){if n==0{break}}
        }){Ok(worker)=>worker,Err(_)=>{let reaped=child.cancel();drop(child);return Err(if reaped{FAILED}else{UNREAPED})}};
        // One in-flight request per mutable owner. Bounded queue cannot be
        // populated by unsolicited child output; there is no log accumulation.
        let (tx,jobs)=mpsc::sync_channel::<Work>(1);
        let (results,rx)=mpsc::sync_channel(1);
        let clean_finish=Arc::new(AtomicBool::new(false));let worker_finish=clean_finish.clone();
        let worker=match thread::Builder::new().name("reader-host-pipe".into()).spawn(move||{
            let mut output=std::io::BufReader::new(output);
            while let Ok(job)=jobs.recv(){
                let result=exchange_work(Some(job),&mut input,&mut output);
                let failed=result.is_err();
                if results.send(result).is_err()||failed{return}
            }
            // Closed queue is native-owned shutdown, never a renderer Work.
            // Legacy EOF is unchanged; Scancore sends one exact global id.
            if exchange_work(None,&mut input,&mut output).is_ok(){worker_finish.store(true,Ordering::Release);}
        }) {Ok(worker)=>worker,Err(_)=>{let reaped=child.cancel();drop(child);
            let joined=if reaped{errors.join().is_ok()}else{drop(errors);false};
            return Err(if reaped&&joined{FAILED}else{UNREAPED})}};
        Ok(Self{child:Some(child),errors:Some(errors),tx:Some(tx),rx,worker:Some(worker),seq:initial_seq,in_flight:None,reaped:None,clean_finish})
    }
    pub(crate) fn sequence(&self)->u64{self.seq}
    pub(crate) fn request(&mut self,op:Op,src:i64,payload:Vec<u8>,stop:&AtomicBool,timeout:Duration)->Result<Vec<u8>,&'static str>{
        self.request_scoped(op,src,payload,stop,timeout,None)
    }
    pub(crate) fn request_scoped(&mut self,op:Op,src:i64,payload:Vec<u8>,stop:&AtomicBool,timeout:Duration,broker:Option<BrokerPlan>)->Result<Vec<u8>,&'static str>{
        if self.tx.is_none()||stop.load(Ordering::Acquire)||payload.len()>REQUEST_MAX-18 {
            self.abort();return Err(FAILED)
        }
        let Some(seq)=self.seq.checked_add(1).filter(|v|*v<=i64::MAX as u64) else{self.abort();return Err(FAILED)};
        self.seq=seq;
        let deadline=Instant::now()+timeout;
        let cancel=Arc::new(AtomicBool::new(false));self.in_flight=Some(cancel.clone());
        if self.tx.as_ref().unwrap().try_send(Work{op,seq,src,payload,broker,cancel,deadline}).is_err(){self.abort();return Err(FAILED)}
        loop {
            let remaining=deadline.saturating_duration_since(Instant::now());
            let stopped=stop.load(Ordering::Acquire);
            if stopped||remaining.is_zero(){
                if !stopped{log::warn!("Native Reader op={:?} stage=host-wait reason=timeout",op);}
                self.abort();return Err(FAILED)
            }
            match self.rx.recv_timeout(remaining.min(Duration::from_millis(20))){
                Ok(Ok(response))=>{
                    if stop.load(Ordering::Acquire)||Instant::now()>=deadline||!self.child.as_ref().is_some_and(ChildControl::alive){
                        self.abort();return Err(FAILED)
                    }
                    self.in_flight.take();return Ok(response)
                }
                Ok(Err(_))|Err(mpsc::RecvTimeoutError::Disconnected)=>{
                    log::warn!("Native Reader op={:?} stage=host-exchange reason=pipe-or-protocol",op);
                    self.abort();return Err(FAILED)
                }
                Err(mpsc::RecvTimeoutError::Timeout)=>if !self.child.as_ref().is_some_and(ChildControl::alive){self.abort();return Err(FAILED)},
            }
        }
    }
    fn join_workers(&mut self,reaped:bool)->bool{
        // Without confirmed Job0 a blocking pipe may never finish. Drop the
        // join handles after the native kill-on-close guard and permanently
        // refuse source switch; never hang the owner waiting for unproved reap.
        if !reaped{drop(self.worker.take());drop(self.errors.take());return false}
        let io=self.worker.take().map_or(true,|worker|worker.join().is_ok());
        let err=self.errors.take().map_or(true,|worker|worker.join().is_ok());
        io&&err
    }
    pub(crate) fn alive(&self)->bool{self.child.as_ref().is_some_and(ChildControl::alive)}
    pub(crate) fn abort(&mut self){
        if let Some(cancel)=self.in_flight.take(){cancel.store(true,Ordering::Release);}
        drop(self.tx.take());
        let mut reaped=self.reaped.unwrap_or(false);
        if let Some(child)=self.child.take(){
            reaped=child.cancel();
            drop(child); // final kill-on-close guard even on failed wait
            if !reaped{log::error!("Owned Reader Job cancellation did not confirm active zero");}
        }
        let joined=self.join_workers(reaped);self.reaped=Some(reaped&&joined);
    }
    pub(crate) fn close_clean(&mut self)->Result<(),&'static str>{
        if self.in_flight.is_some(){self.abort();return Err(FAILED)}
        // Factory proof requires natural EOF exit0 and actual Job0. A
        // confirmed cancellation can authorize a safe switch, not admission.
        drop(self.tx.take());
        let Some(child)=self.child.take() else{return Err(FAILED)};
        let clean=child.close();
        let reaped=clean||child.cancel();
        drop(child);
        let joined=self.join_workers(reaped);self.reaped=Some(reaped&&joined);
        if clean&&joined&&self.clean_finish.load(Ordering::Acquire){Ok(())}else{Err(FAILED)}
    }
    pub(crate) fn close_for_switch(&mut self)->Result<(),&'static str>{
        if self.child.is_some(){let _=self.close_clean();}
        if self.reaped==Some(true){Ok(())}else{Err(FAILED)}
    }
    pub(crate) fn close(&mut self){
        if self.close_clean().is_err(){log::error!("Owned Reader Job did not confirm clean EOF");}
    }
}
impl<C:ChildControl> Drop for PipeHost<C> {fn drop(&mut self){self.abort()}}

#[cfg(test)]
#[test]
fn unconfirmed_reap_does_not_join_blocked_worker_or_allow_switch(){
    use std::{fs::OpenOptions,sync::atomic::AtomicU64};
    static NEXT:AtomicU64=AtomicU64::new(1);
    struct Unreaped;impl ChildControl for Unreaped{
        fn alive(&self)->bool{true}fn cancel(&self)->bool{false}fn close(&self)->bool{false}
    }
    let dir=std::env::temp_dir().join(format!("tsugi-unreaped-host-{}-{}",std::process::id(),NEXT.fetch_add(1,Ordering::Relaxed)));
    std::fs::create_dir(&dir).unwrap();
    let files=["in","out","err"].map(|name|OpenOptions::new().read(true).write(true).create_new(true).open(dir.join(name)).unwrap());
    let [input,output,errors]=files;
    let stop=Arc::new(AtomicBool::new(false));let worker_stop=stop.clone();
    let mut pipe=PipeHost::from_pipes_with(Unreaped,input,output,errors,0,move|_,_,_|{
        worker_stop.store(true,Ordering::Release);
        thread::sleep(Duration::from_secs(3));Err(FAILED)
    }).unwrap();
    let start=Instant::now();
    assert!(pipe.request(Op::Inventory,42,vec![],&stop,Duration::from_secs(15)).is_err());
    assert!(stop.load(Ordering::Acquire)&&start.elapsed()<Duration::from_secs(2),"unreaped worker was joined");
    assert!(pipe.close_for_switch().is_err());drop(pipe);
    // Detached worker still holds its private temp files until its bounded
    // test wait ends; do not make cleanup part of the timing assertion.
    thread::sleep(Duration::from_secs(3));let _=std::fs::remove_dir_all(&dir);
}
