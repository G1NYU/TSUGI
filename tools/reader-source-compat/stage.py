#!/usr/bin/env python3
"""Stage narrowly selected exact source modules, without full server project.
Research authored fixture only, no publisher or production runtime."""
import hashlib,json,pathlib,re,shutil,subprocess,sys
up,host,root=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:4])
here=pathlib.Path(__file__).parent
def check(c,msg):
    if not c:raise ValueError(msg)
def git(path,*args):return subprocess.check_output(["git","-C",str(path),*args],text=True).strip()
check(git(up,"rev-parse","HEAD")=="9f8cc818b5df6d0e7e10e0de415903635d2c04de","exact upstream commit")
check(git(up,"rev-parse","HEAD^{tree}")=="3237c2112d0212cbaf8b17a7cf29ea88157c0138","exact upstream tree")
check(git(host,"rev-parse","HEAD")=="b4f448f54e3aafd856021795a79729e03afcc0ac","exact prior authored host")
h=host/"tools/tsugi-reader-mango-stdio-lab"
root.mkdir()
for name in ["AndroidCompat","server/server-config"]:
    shutil.copytree(up/name,root/name,ignore=shutil.ignore_patterns("build",".gradle"))
(root/"gradle").mkdir()
shutil.copyfile(up/"gradle/libs.versions.toml",root/"gradle/libs.versions.toml")
for name in ["settings.gradle.kts","build.gradle.kts"]:
    shutil.copyfile(here/name,root/name)
(root/"compat/src/main/kotlin").mkdir(parents=True)
shutil.copyfile(here/"compat.gradle.kts",root/"compat/build.gradle.kts")
dst=root/"compat/src/main/kotlin"; src=up/"server/src/main/kotlin"
def source(name):
    target=dst/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(src/name,target);return target
for p in sorted((src/"eu/kanade/tachiyomi").rglob("*.kt")):
    rel=p.relative_to(src).as_posix()
    if "/source/local/" not in rel and "/util/storage/" not in rel and rel.endswith(".kt"):source(rel)
for tail in ["manga/impl/util/AndroidManifestParser.kt","manga/impl/util/PackageTools.kt",
            "manga/impl/util/BytecodeEditor.kt","manga/impl/util/ChildFirstURLClassLoader.kt",
            "manga/impl/util/lang/RxCoroutineBridge.kt","manga/impl/util/lang/JsonObject.kt",
            "manga/impl/util/source/StubSource.kt","manga/impl/util/storage/ImageUtil.kt"]:
    source("suwayomi/tachidesk/"+tail)
# Preserve upstream MPL file header and public ABI, no SQL or extension path fallback.
p=src/"suwayomi/tachidesk/manga/impl/util/source/GetSource.kt"
orig=p.read_text(encoding="utf-8")
head=orig[:orig.index("import ")]
registry=dst/"suwayomi/tachidesk/manga/impl/util/source/GetSource.kt"
registry.parent.mkdir(parents=True,exist_ok=True)
registry.write_text(head+'''import eu.kanade.tachiyomi.source.Source
import java.util.concurrent.ConcurrentHashMap

/** One process per owned Reader session. Nothing is loaded from storage or discovered. */
object GetSource {
    private val sourceCache = ConcurrentHashMap<Long, Source>()
    suspend fun getSourceOrNull(sourceId: Long): Source? = sourceCache[sourceId]
    suspend fun getSourceOrStub(sourceId: Long): Source = getSourceOrNull(sourceId) ?: StubSource(sourceId)
    fun registerSource(sourcePair: Pair<Long, Source>) {
        require(sourcePair.first == sourcePair.second.id)
        val prior = sourceCache.putIfAbsent(sourcePair.first, sourcePair.second)
        require(prior == null || prior === sourcePair.second)
    }
    fun unregisterSource(sourceId: Long) { sourceCache.remove(sourceId) }
    fun unregisterAllSources() { (sourceCache - 0L).keys.forEach(sourceCache::remove) }
}
''',encoding="utf-8")
# Ordinary challenge responses are returned unchanged; no FlareSolverr calls,
# cookies derived from challenge bypass, remote solver, or retry path.
cf=dst/"eu/kanade/tachiyomi/network/interceptor/CloudflareInterceptor.kt"
head=cf.read_text(encoding="utf-8").split("import ",1)[0]
cf.write_text(head+'''import okhttp3.Interceptor
import okhttp3.Response

/** Legacy extension ABI, no challenge-solving implementation. */
class CloudflareInterceptor(@Suppress("UNUSED_PARAMETER") setUserAgent: (String) -> Unit) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response = chain.proceed(chain.request())
}
''',encoding="utf-8")
# Frozen ABI AppInfo requires exact upstream VERSION but no server build plugin.
generated=dst/"suwayomi/tachidesk/server/generated/BuildConfig.kt"
generated.parent.mkdir(parents=True,exist_ok=True)
generated.write_text('package suwayomi.tachidesk.server.generated\nobject BuildConfig { const val VERSION = "v2.4.2373" }\n',encoding="utf-8")
server=(src/"suwayomi/tachidesk/server/ServerSetup.kt").read_text(encoding="utf-8")
match=re.search(r"class ApplicationDirs\([\s\S]*?\n\}\n",server)
check(match is not None,"exact ApplicationDirs source")
dirs=dst/"suwayomi/tachidesk/server/ApplicationDirs.kt"
dirs.write_text(server[:server.index("import ")]+"import xyz.nulldev.ts.config.ApplicationRootDir\n\n"+match.group(),encoding="utf-8")
# Replace, rather than duplicate, the actual Config-module class.
shutil.copyfile(h/"ApplicationRootDir.kt",root/"AndroidCompat/Config/src/main/java/xyz/nulldev/ts/config/ApplicationRootDir.kt")
# Config DTO annotations only, not a server/schema runtime.
sc=root/"server/server-config/build.gradle.kts"; d=sc.read_text()
check(d.count("implementation(libs.graphql.kotlin.scheme)")==1,"exact config compile dependency")
sc.write_text(d.replace("implementation(libs.graphql.kotlin.scheme)","compileOnly(libs.graphql.kotlin.scheme)"))
# Compile the prior accepted authored adapter entry without WebView provisioning.
m=(h/"Main.kt").read_text(encoding="utf-8")
m=m.replace("import suwayomi.tachidesk.server.util.CEFManager\n","")
m=m.replace("import suwayomi.tachidesk.manga.impl.util.PackageTools\n","import suwayomi.tachidesk.manga.impl.util.PackageTools\nimport suwayomi.tachidesk.manga.impl.util.source.GetSource\n")
check("single<KcefWebViewProvider.InitBrowserHandler> { CookieHandOver }" in m,"exact host init")
m=m.replace("                single<KcefWebViewProvider.InitBrowserHandler> { CookieHandOver }\n","")
start=m.index("/** A web view starts with the cookies")
end=m.index("private fun registryFile()",start)
m=m[:start]+'''private fun prepareWebView() {
    WebView.setProviderFactory { error("WebView is not available in the authored compatibility lab") }
}

'''+m[end:]
check("        loaded.forEach { sources[it.id] = it }" in m,"authored fixture registration")
m=m.replace("        loaded.forEach { sources[it.id] = it }",
    "        loaded.forEach { sources[it.id] = it; GetSource.registerSource(it.id to it) }\n"+
    "        check(runBlocking { loaded.all { GetSource.getSourceOrNull(it.id) === it } && GetSource.getSourceOrNull(Long.MIN_VALUE) == null })")
check("rootClass.protectionDomain.codeSource.location == PipeReply::class.java.protectionDomain.codeSource.location" in m,"exact old origin check")
m=m.replace("rootClass.protectionDomain.codeSource.location == PipeReply::class.java.protectionDomain.codeSource.location",
            "rootClass.protectionDomain.codeSource.location == GlobalConfigManager::class.java.protectionDomain.codeSource.location")
path=dst/"mango/host/Main.kt";path.parent.mkdir(parents=True,exist_ok=True);path.write_text(m,encoding="utf-8")
(root/"authored-fixture").mkdir()
for n in ["Synthetic.java","SyntheticFactory.java","verify.py","LICENSE-Mango","NOTICE-Mango","LICENSE-Suwayomi"]:
    shutil.copyfile(h/n,root/"authored-fixture"/n)
# No root server application/buildSrc/HTTP server or package manager build.
check(not (root/"server/build.gradle.kts").exists() and not (root/"buildSrc").exists(),"server project accidentally staged")
check(not (dst/"suwayomi/tachidesk/Main.kt").exists(),"server launcher accidentally staged")
paths=[p for p in sorted(root.rglob("*")) if p.is_file()]
(root/"source-inventory.json").write_text(json.dumps({"upstreamCommit":git(up,"rev-parse","HEAD"),"hostCommit":git(host,"rev-parse","HEAD"),"files":[{"path":p.relative_to(root).as_posix(),"bytes":p.stat().st_size,"sha256":hashlib.sha256(p.read_bytes()).hexdigest()} for p in paths]},indent=2))
print("MINIMAL_SOURCE_STAGED",len(paths),"files; no upstream server application")
