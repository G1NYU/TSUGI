#[cfg(not(windows))]
fn main() {
    panic!("Windows acceptance only")
}
#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    win::main()
}
#[cfg(windows)]
mod win;

#[cfg(windows)]
mod fixture;
#[cfg(windows)]
mod read_aidoku;
#[cfg(windows)]
mod read_aidoku_fixture;
