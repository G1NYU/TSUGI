#[cfg(not(windows))]
fn main() {
    panic!("Windows acceptance only")
}
#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    use anyhow::{Context, ensure};
    use std::{
        fs,
        io::Write,
        net::{SocketAddr, TcpStream},
        path::PathBuf,
        time::Duration,
    };
    use windows_sys::Win32::System::{Threading::SetEvent,Diagnostics::Debug::{GetErrorMode,SEM_FAILCRITICALERRORS,SEM_NOGPFAULTERRORBOX}};
    fn milestone(marker:&'static [u8])->anyhow::Result<()>{
        let mut out=std::io::stdout().lock();
        out.write_all(marker)?;out.flush()?;Ok(())
    }
    milestone(b"QA-PROBE enter\n")?;
    let required=SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX;
    let inherited=unsafe{GetErrorMode()}&required==required;
    ensure!(inherited,"QA error mode not inherited");
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    ensure!(args.len() == 3, "probe args");
    let sentinel = PathBuf::from(&args[0]);
    let port = args[1].to_str().context("port")?.parse::<u16>()?;
    let decoy = args[2].to_str().context("decoy")?.parse::<usize>()?;
    milestone(b"QA-PROBE args\n")?;
    // Current directory is pinned by the parent to this exact AppContainer
    // data folder. Windows must redirect the supplied token-local value,
    // not leave it pointing at the outer standard-user profile.
    let cwd=std::env::current_dir().context("probe owned cwd")?;
    let local=std::env::var_os("LOCALAPPDATA").context("probe redirected LocalAppData")?;
    let redirected=PathBuf::from(local);
    let same=cwd.is_absolute()&&redirected.is_absolute()&&cwd.to_str().zip(redirected.to_str()).is_some_and(|(a,b)|a.eq_ignore_ascii_case(b));
    ensure!(same,"probe LocalAppData not redirected to exact owned data");
    milestone(b"QA-PROBE env\n")?;
    let file = fs::read(sentinel).is_err_and(|e| {
        e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(5)
    });
    milestone(b"QA-PROBE file\n")?;
    let network = TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(700),
    )
    .is_err_and(|e| {
        e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(10013)
    });
    milestone(b"QA-PROBE net\n")?;
    // Parent validates its exact inheritable decoy stays nonsignaled. Numeric handle reuse does not count as a proof failure unless parent decoy actually signals.
    unsafe {
        SetEvent(decoy as *mut core::ffi::c_void);
    }
    milestone(b"QA-PROBE decoy\n")?;
    ensure!(file && network, "sandbox access unexpectedly allowed");
    println!(
        "{}",
        serde_json::json!({"protected_file_denied":file,"loopback_denied":network,"redirected_local_appdata":same,"qa_error_mode_inherited":inherited})
    );
    Ok(())
}
