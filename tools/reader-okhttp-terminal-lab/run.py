import os,pathlib,socket,subprocess
assert os.geteuid()==10001 and set(x.name for x in pathlib.Path("/sys/class/net").iterdir())=={"lo"}
assert len(pathlib.Path("/proc/net/route").read_text().splitlines())==1
assert not pathlib.Path("/var/run/docker.sock").exists()
try:
    with socket.socket() as s:s.settimeout(.5);s.connect(("192.0.2.1",443));raise AssertionError()
except OSError:pass
env={"PATH":"/usr/bin:/bin","HOME":"/tmp","LANG":"C.UTF-8","TSUGI_BROKER_FIXTURE_CERT_DIR":"/opt/fixture/certs"}
r=subprocess.run(["/opt/fixture/broker-test","--test-threads=1","--nocapture"],env=env,cwd="/tmp",timeout=60)
assert r.returncode==0
