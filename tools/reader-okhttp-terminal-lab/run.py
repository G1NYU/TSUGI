import os,pathlib,socket,subprocess
assert os.geteuid()==10001 and set(x.name for x in pathlib.Path("/sys/class/net").iterdir())=={"lo"}
assert len(pathlib.Path("/proc/net/route").read_text().splitlines())==1
assert not pathlib.Path("/var/run/docker.sock").exists()
try:
    with socket.socket() as s:s.settimeout(.5);s.connect(("192.0.2.1",443));raise AssertionError()
except OSError:pass
java="/opt/fixture/jre/bin/java"
base=[java,"-Xmx192m","-Djava.io.tmpdir=/tmp","-javaagent:/opt/fixture/agent.jar"]
cp="/opt/fixture/agent.jar:/opt/fixture/runtime.jar"
env={"PATH":"/opt/fixture/jre/bin:/usr/bin:/bin","HOME":"/tmp","LANG":"C.UTF-8"}
def run(classpath):
    return subprocess.run(base+["-cp",classpath,"lab.FixtureMain"],env=env,cwd="/tmp",capture_output=True,timeout=20,text=True)
r=run(cp);print(r.stdout,end="");print(r.stderr,end="");assert r.returncode==0
r=run("/opt/fixture/negative:"+cp);assert r.returncode==70 and "TERMINAL_AGENT_REFUSED" in r.stderr and "OKHTTP_TERMINAL" not in r.stdout,(r.returncode,r.stdout,r.stderr)
print("OKHTTP_EXACT_TARGET_TAMPER_REFUSED_PRE_EXECUTION")
