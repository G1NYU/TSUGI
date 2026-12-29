#![cfg_attr(windows,windows_subsystem = "windows")]
#[cfg(windows)]
#[path="../machine_ipc.rs"]
mod machine_ipc;
#[cfg(windows)]
#[path="../machine_controller.rs"]
mod machine_controller;
#[cfg(windows)]
fn main(){
    let result=(||->Result<(),&'static str>{
        machine_controller::secure_process()?;
        let args=std::env::args_os().skip(1).map(|v|v.into_string().map_err(|_|"update-integrity"))
            .collect::<Result<Vec<_>,_>>()?;
        let mode=args.first().map(String::as_str).ok_or("update-integrity")?;
        match mode{
            "--machine-setup-preflight"|"--machine-setup-initialize" if args.len()==1=>
                machine_controller::maintenance(mode,None),
            "--machine-setup-check"|"--machine-setup-commit"|"--machine-uninstall" if args.len()==2=>
                machine_controller::maintenance(mode,Some(args[1].parse().map_err(|_|"update-integrity")?)),
            "--machine-update" if args.len()==4=>
                machine_controller::update(args[1].parse().map_err(|_|"update-integrity")?,args[2].parse().map_err(|_|"update-integrity")?,&args[3]),
            _=>Err("update-integrity")
        }
    })();
    std::process::exit(if result.is_ok(){0}else{2})
}
#[cfg(not(windows))]
fn main(){std::process::exit(2)}
