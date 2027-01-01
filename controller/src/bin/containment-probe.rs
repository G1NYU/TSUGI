#[cfg(not(windows))]
fn main() {
    panic!("Windows acceptance only")
}
#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    use anyhow::{Context, ensure};
    use std::{
        fs,
        net::{SocketAddr, TcpStream},
        path::PathBuf,
        time::Duration,
    };
    use windows_sys::Win32::System::Threading::SetEvent;
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    ensure!(args.len() == 3, "probe args");
    let sentinel = PathBuf::from(&args[0]);
    let port = args[1].to_str().context("port")?.parse::<u16>()?;
    let decoy = args[2].to_str().context("decoy")?.parse::<usize>()?;
    let file = fs::read(sentinel).is_err_and(|e| {
        e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(5)
    });
    let network = TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(700),
    )
    .is_err_and(|e| {
        e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(10013)
    });
    // Parent validates its exact inheritable decoy stays nonsignaled. Numeric handle reuse does not count as a proof failure unless parent decoy actually signals.
    unsafe {
        SetEvent(decoy as *mut core::ffi::c_void);
    }
    ensure!(file && network, "sandbox access unexpectedly allowed");
    println!(
        "{}",
        serde_json::json!({"protected_file_denied":file,"loopback_denied":network})
    );
    Ok(())
}
