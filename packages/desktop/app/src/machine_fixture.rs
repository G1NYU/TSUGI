//! Lab-only exact local package witness. No production binary may admit
//! this CLI, a private package source ref, or a caller-selected archive.
use std::path::PathBuf;
pub fn enabled()->bool{matches!(option_env!("TSUGI_MACHINE_UPDATE_FIXTURE"),Some("1"))}
#[derive(Clone,Copy,PartialEq,Eq)]
pub enum Mode{Normal,FailChild,PauseAfterTrial}
pub struct Fixture{
    pub path:PathBuf,pub bytes:u64,pub sha:String,pub commit:String,pub tag:String,pub mode:Mode,
}
fn hex(value:&str,n:usize)->bool{value.len()==n&&value.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
impl Fixture{
    pub fn parse(args:&[String])->Result<Self,&'static str>{
        if !enabled()||args.len()!=6{return Err("update-integrity")}
        let bytes=args[1].parse::<u64>().ok().filter(|v|*v>0&&*v<=2*1024*1024*1024).ok_or("update-integrity")?;
        let path=PathBuf::from(&args[0]);
        if !path.is_absolute()||!hex(&args[2],64)||!hex(&args[3],40)||args[4].len()>32||
            !args[4].starts_with('v')||!args[4][1..].bytes().all(|b|b.is_ascii_digit()||b==b'.'){return Err("update-integrity")}
        let mode=match args[5].as_str(){"normal"=>Mode::Normal,"fail-child"=>Mode::FailChild,"pause-after-trial"=>Mode::PauseAfterTrial,_=>return Err("update-integrity")};
        Ok(Self{path,bytes,sha:args[2].clone(),commit:args[3].clone(),tag:args[4].clone(),mode})
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn machine_fixture_parser_is_compile_time_only(){
        let args=vec![r"C:\fixture.zip".to_owned(),"123".into(),"a".repeat(64),"b".repeat(40),"v1.1.10".into(),"normal".into()];
        assert_eq!(Fixture::parse(&args).is_ok(),enabled());
        let mut bad=args.clone();bad[2]="not-a-sha".into();
        assert!(Fixture::parse(&bad).is_err());
    }
}
