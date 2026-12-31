//! Windows blocking socket shutdown does not reliably wake a pending receive.
//! Use nonblocking TCP below the unchanged ureq TLS/HTTP layers. A WouldBlock
//! is not a socket timeout: the original I/O timeout is retained across polls.
use super::*;
use std::{io::Write,net::TcpStream};
use ureq::unversioned::transport::{LazyBuffers,RustlsConnector};

const WAIT:Duration=Duration::from_millis(10);

pub(super) struct PollingConnector { stop:Arc<AtomicBool>, tls:RustlsConnector }
impl fmt::Debug for PollingConnector {
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("ReaderPollingConnector")}
}
impl PollingConnector {
    pub(super) fn new(stop:Arc<AtomicBool>)->Self{Self{stop,tls:RustlsConnector::default()}}
}
fn check(stop:&AtomicBool,end:Instant,timeout:NextTimeout)->Result<(),HttpError>{
    if stop.load(Ordering::Acquire){return Err(io::Error::new(io::ErrorKind::ConnectionAborted,"Reader cancelled").into());}
    if Instant::now()>=end{return Err(HttpError::Timeout(timeout.reason));}
    Ok(())
}
impl Connector for PollingConnector {
    type Out=Box<dyn Transport>;
    fn connect(&self,details:&ConnectionDetails,_:Option<()>)->Result<Option<Self::Out>,HttpError>{
        // Only addresses already resolved by the checked resolver; no new DNS,
        // proxy, certificate override or redirect. Preserve finite connect budget.
        if details.config.proxy().is_some()||details.uri.scheme_str()!=Some("https"){return Err(HttpError::HostNotFound);}
        let timeout=details.timeout;
        let budget=(*timeout.after).min(Duration::from_secs(4));
        let ureq::unversioned::transport::time::Instant::Exact(start)=details.now else{return Err(HttpError::Timeout(timeout.reason));};
        let end=start+budget;
        let mut last=HttpError::HostNotFound;
        let count=details.addrs.len();
        for (i,addr) in details.addrs.iter().enumerate(){
            check(&self.stop,end,timeout)?;
            let left=end.saturating_duration_since(Instant::now());
            let part=if i+1==count{left}else{left/2};
            if part.is_zero(){return Err(HttpError::Timeout(timeout.reason));}
            match TcpStream::connect_timeout(addr,part){
                Ok(stream)=>{
                    check(&self.stop,end,timeout)?;
                    stream.set_nonblocking(true)?;
                    if details.config.no_delay(){stream.set_nodelay(true)?;}
                    let raw=PollingTcp{stream,stop:self.stop.clone(),buffers:LazyBuffers::new(details.config.input_buffer_size(),details.config.output_buffer_size())};
                    return self.tls.connect(details,Some(raw)).map(|t|t.map(|v|v.boxed()));
                }
                Err(e) if matches!(e.kind(),io::ErrorKind::TimedOut|io::ErrorKind::WouldBlock)=>last=HttpError::Timeout(ureq::Timeout::Connect),
                Err(e) if e.raw_os_error()==Some(10013)||matches!(e.kind(),io::ErrorKind::ConnectionRefused|io::ErrorKind::HostUnreachable|io::ErrorKind::NetworkUnreachable|io::ErrorKind::NetworkDown|io::ErrorKind::AddrNotAvailable)=>last=e.into(),
                Err(e)=>return Err(e.into()),
            }
        }
        check(&self.stop,end,timeout)?;
        Err(last)
    }
}
struct PollingTcp{stream:TcpStream,stop:Arc<AtomicBool>,buffers:LazyBuffers}
impl fmt::Debug for PollingTcp {
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{f.write_str("ReaderPollingTcp")}
}
impl PollingTcp {
    fn wait(end:Instant){thread::sleep(WAIT.min(end.saturating_duration_since(Instant::now())));}
}
impl Transport for PollingTcp {
    fn buffers(&mut self)->&mut dyn Buffers{&mut self.buffers}
    fn await_input(&mut self,timeout:NextTimeout)->Result<bool,HttpError>{
        let timeout=timeout.for_read();
        let end=Instant::now()+(*timeout.after).min(Duration::from_secs(5));
        loop{
            check(&self.stop,end,timeout)?;
            match self.stream.read(self.buffers.input_append_buf()){
                Ok(n)=>{self.buffers.input_appended(n);return Ok(n>0);}
                Err(e) if e.kind()==io::ErrorKind::WouldBlock=>Self::wait(end),
                Err(e) if e.kind()==io::ErrorKind::Interrupted=>continue,
                Err(e)=>return Err(e.into()),
            }
        }
    }
    fn transmit_output(&mut self,amount:usize,timeout:NextTimeout)->Result<(),HttpError>{
        let timeout=timeout.for_write();
        let end=Instant::now()+(*timeout.after).min(Duration::from_secs(4));
        let mut sent=0;
        while sent<amount{
            check(&self.stop,end,timeout)?;
            match self.stream.write(&self.buffers.output()[sent..amount]){
                Ok(0)=>return Err(io::Error::new(io::ErrorKind::WriteZero,"Reader socket closed").into()),
                Ok(n)=>sent+=n,
                Err(e) if e.kind()==io::ErrorKind::WouldBlock=>Self::wait(end),
                Err(e) if e.kind()==io::ErrorKind::Interrupted=>continue,
                Err(e)=>return Err(e.into()),
            }
        }
        Ok(())
    }
    fn is_open(&mut self)->bool{
        // This broker never pools sockets. Do not consume any byte to probe.
        false
    }
}
