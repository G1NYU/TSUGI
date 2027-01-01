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
    use windows_sys::Win32::System::Diagnostics::Debug::{GetErrorMode,SEM_FAILCRITICALERRORS,SEM_NOGPFAULTERRORBOX};
    fn milestone(marker:&'static [u8])->anyhow::Result<()>{
        let mut out=std::io::stdout().lock();
        out.write_all(marker)?;out.flush()?;Ok(())
    }
    milestone(b"QA-PROBE enter\n")?;
    let required=SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX;
    let inherited=unsafe{GetErrorMode()}&required==required;
    ensure!(inherited,"QA error mode not inherited");
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    ensure!(args.len() == 2, "probe args");
    let sentinel = PathBuf::from(&args[0]);
    let port = args[1].to_str().context("port")?.parse::<u16>()?;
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
    use std::io::ErrorKind;
    match fs::read(sentinel) {
        Err(e) if e.kind() == ErrorKind::PermissionDenied || e.raw_os_error() == Some(5) => (),
        Ok(_) => std::process::exit(41),
        Err(_) => std::process::exit(42),
    }
    milestone(b"QA-PROBE file\n")?;
    let timed_out = match TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(3500),
    ) {
        Err(e) if e.kind() == ErrorKind::PermissionDenied || e.raw_os_error() == Some(10013) => false,
        Ok(_) => std::process::exit(51),
        Err(e) if e.kind() == ErrorKind::TimedOut => true,
        Err(e) if e.kind() == ErrorKind::ConnectionRefused => std::process::exit(53),
        Err(_) => std::process::exit(54),
    };
    milestone(b"QA-PROBE net\n")?;
    println!(
        "{}",
        serde_json::json!({"protected_file_denied":true,"connect_timeout":timed_out,"pid":std::process::id(),"redirected_local_appdata":same,"qa_error_mode_inherited":inherited})
    );
    Ok(())
}
