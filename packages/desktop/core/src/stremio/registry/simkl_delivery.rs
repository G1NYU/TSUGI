//! Durable, single-flight SIMKL history delivery, owned by the native actor.
//! Network requests never run on the playback thread or change media grants.
use super::{Action,profiles::Profiles,simkl::{Delivery,DeliveryResult},store::Store};
use std::{sync::mpsc,thread,time::{Duration,Instant}};
const PACE:Duration=Duration::from_secs(3);
const DISK_RETRY:Duration=Duration::from_secs(5);

struct Flight{
    profile_id:u32,delivery:Delivery,rx:mpsc::Receiver<DeliveryResult>,
    thread:Option<thread::JoinHandle<()>>,result:Option<DeliveryResult>,
}
impl Drop for Flight{
    fn drop(&mut self){
        self.delivery.cancel_before_write();
        if let Some(handle)=self.thread.take(){let _=handle.join();}
    }
}
pub(super) struct AutoSync{flight:Option<Flight>,next_at:Instant}
impl AutoSync{
    pub(super) fn new()->Self{Self{flight:None,next_at:Instant::now()}}
    pub(super) fn permit(&self,action:&Action)->bool{
        let Some(flight)=&self.flight else{return true;};
        match action{
            Action::ProfileSwitch{profile_id} if *profile_id!=flight.profile_id=>{
                flight.delivery.cancel_before_write();true
            }
            Action::ProfileRemove{profile_id,..} if *profile_id==flight.profile_id=>flight.delivery.cancel_before_write(),
            Action::ProfileRequest{profile_id,action} if *profile_id==flight.profile_id=>{
                // Account mutations and explicit provider I/O must not race
                // a completion. Lookup-only flights can safely be cancelled.
                let sensitive=matches!(action.as_ref(),Action::SimklAutoEnable{..}|Action::SimklAutoClearReview|
                    Action::SimklDisconnect|Action::SimklPinStart{..}|Action::SimklPinPoll|
                    Action::SimklCompletion{..}|Action::SimklListSet{..}|Action::SimklLibraryReview);
                !sensitive||flight.delivery.cancel_before_write()
            }
            _=>true,
        }
    }
    pub(super) fn tick(&mut self,store:&Store,profiles:&mut Profiles){
        if let Some(flight)=&mut self.flight{
            if flight.result.is_none(){
                match flight.rx.try_recv(){
                    Ok(result)=>flight.result=Some(result),
                    Err(mpsc::TryRecvError::Empty)=>return,
                    Err(mpsc::TryRecvError::Disconnected)=>flight.result=Some(flight.delivery.interrupted()),
                }
            }
            if Instant::now()<self.next_at{return;}
            let mut next=profiles.clone();
            if next.finish_simkl(flight.profile_id,&flight.delivery,flight.result.as_ref().unwrap()){
                if store.save(&next).is_err(){
                    // Persist the receipt only; never issue a second POST.
                    self.next_at=Instant::now()+DISK_RETRY;return;
                }
                *profiles=next;
            }
            self.flight=None;self.next_at=Instant::now()+PACE;return;
        }
        if Instant::now()<self.next_at{return;}
        self.next_at=Instant::now()+PACE;
        let mut next=profiles.clone();
        let Some((profile_id,delivery))=next.claim_simkl()else{return;};
        // Claim and flush before any request. A crash after this point
        // becomes review-needed on restore rather than an automatic replay.
        if store.save(&next).is_err(){self.next_at=Instant::now()+DISK_RETRY;return;}
        *profiles=next;
        let (tx,rx)=mpsc::sync_channel(1);
        let task=delivery.clone();
        let spawned=thread::Builder::new().name("tsugi-simkl-delivery".into()).spawn(move||{let _=tx.send(task.run());});
        self.flight=Some(match spawned{
            Ok(handle)=>Flight{profile_id,delivery,rx,thread:Some(handle),result:None},
            Err(_)=>Flight{profile_id,delivery,rx,thread:None,result:Some(DeliveryResult::Cancelled)},
        });
    }
}
