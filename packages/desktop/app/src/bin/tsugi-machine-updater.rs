#![cfg_attr(windows,windows_subsystem = "windows")]
#[cfg(windows)]
#[path="../machine_ipc.rs"]
mod machine_ipc;
#[cfg(windows)]
#[path="../machine_controller.rs"]
mod machine_controller;
#[cfg(windows)]
#[path="../machine_fixture.rs"]
mod machine_fixture;
#[cfg(windows)]
fn main(){
    let result=(||->Result<(),&'static str>{
        let args=std::env::args_os().skip(1).map(|v|v.into_string().map_err(|_|"update-integrity"))
            .collect::<Result<Vec<_>,_>>()?;
        let mode=args.first().map(String::as_str).ok_or("update-integrity")?;
        if mode=="--check-machine-launcher-protocol"&&args.len()==2{
            return if args[1]=="1"{Ok(())}else{Err("update-integrity")}
        }
        if mode=="--check-machine-fixture-disabled"&&args.len()==1{
            return if machine_fixture::enabled(){Err("update-integrity")}else{Ok(())}
        }
        machine_controller::secure_process()?;
        match mode{
            "--machine-setup-preflight"|"--machine-setup-initialize" if args.len()==1=>
                machine_controller::maintenance(mode,None),
            "--machine-setup-check"|"--machine-setup-commit"|"--machine-uninstall" if args.len()==2=>
                machine_controller::maintenance(mode,Some(args[1].parse().map_err(|_|"update-integrity")?)),
            "--machine-update" if args.len()==4=>
                machine_controller::update(args[1].parse().map_err(|_|"update-integrity")?,args[2].parse().map_err(|_|"update-integrity")?,&args[3],None),
            "--machine-update-fixture" if args.len()==10&&machine_fixture::enabled()=>
                machine_controller::update(args[1].parse().map_err(|_|"update-integrity")?,args[2].parse().map_err(|_|"update-integrity")?,&args[3],Some(machine_fixture::Fixture::parse(&args[4..])?)),
            _=>Err("update-integrity")
        }
    })();
    std::process::exit(if result.is_ok(){0}else{2})
}
#[cfg(not(windows))]
fn main(){std::process::exit(2)}
