"""Build the actual bounded gateway and wire checks in an isolated test crate.

The desktop Reader broker is Windows-only; this Linux fixture exercises the
same gateway and exact protobuf validation without a native Window. It has no
production pairing store or credentials. Pass only a disposable local relay.
"""
import argparse
import json
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("directory", type=Path)
args = parser.parse_args()
root = args.directory.resolve()
root.mkdir(parents=True, exist_ok=True)
src = root / "src"
src.mkdir(exist_ok=True)
core = Path(__file__).resolve().parents[3] / "core" / "src"
source = (core / "read_mihon_import.rs").read_text()
start = source.index("#[derive(Clone, Debug, PartialEq, Eq)]")
end = source.index("fn digest(bytes:")
# Use the actual parser and private/position guards, not a second implementation.
(src / "wire.rs").write_text(
    'use std::{io::{Read,Write},collections::{BTreeMap,BTreeSet}};\n'
    'use flate2::{read::GzDecoder,write::GzEncoder,Compression};\n'
    'const MAX_BYTES:usize=32*1024*1024;const INVALID:&str="invalid wire";\n'
    + source[start:end]
)
(src / "main.rs").write_text(
    '#[path=' + json.dumps(str(core / "read_sync_gateway.rs")) + ']\nmod gateway;\nmod wire;\n'
    + r'''
fn main(){
 let mut input=String::new();std::io::stdin().read_line(&mut input).unwrap();
 let v:serde_json::Value=serde_json::from_str(&input).unwrap();
 let base=v["base"].as_str().unwrap();let token=v["token"].as_str().unwrap();
 assert!(base.starts_with("http://127.0.0.1:"));
 gateway::check(base,token).expect("fixture capability");
 let g=gateway::Gateway::start(base.to_owned(),token.to_owned(),wire::validate_sync_upload,wire::validate_sync_download).unwrap();
 println!("{}",serde_json::json!({"address":g.address,"capability":g.capability}));
 input.clear();std::io::stdin().read_line(&mut input).unwrap();
 let remote=g.receipt().expect("confirmed merge receipt");
 let local=std::fs::read(input.trim()).unwrap();
 wire::verify_sync_progress(&remote,&local).expect("local exact progress");
 println!("PASS: production gateway and exact progress verification");
}
''')
(root / "Cargo.toml").write_text('''[package]
name="komikku-gateway-test"
version="0.1.0"
edition="2024"
[dependencies]
ureq="=3.5.2"
url="2"
serde_json="1"
getrandom="0.4"
flate2="1"
''')
subprocess.run(["cargo", "test"], cwd=root, check=True)
subprocess.run(["cargo", "build"], cwd=root, check=True)
