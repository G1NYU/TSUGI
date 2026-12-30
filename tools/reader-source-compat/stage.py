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
            "manga/impl/util/ChildFirstURLClassLoader.kt",
            "manga/impl/util/lang/RxCoroutineBridge.kt","manga/impl/util/lang/JsonObject.kt",
            "manga/impl/util/source/StubSource.kt","manga/impl/util/storage/ImageUtil.kt"]:
    source("suwayomi/tachidesk/"+tail)
# JAR-first: no APK conversion, installation or dynamic DEX/JAR discovery.
# Preserve method/class signatures but reject before touching filesystem.
loader=dst/"suwayomi/tachidesk/manga/impl/util/PackageTools.kt"
m=loader.read_text()
m=re.sub(r"^import com\.googlecode\.(?:d2j|dex2jar)\.[^\n]+\n","",m,flags=re.M)
start=m.index("    /**\n     * Convert dex to jar")
end=m.index("    /** A modified version",start)
m=m[:start]+'''    /** JAR-only host: native admission supplies an already reviewed signed JAR. */
    @Suppress("UNUSED_PARAMETER")
    fun dex2jar(dexFile: Path, jarFile: Path) {
        throw UnsupportedOperationException("APK conversion is not supported")
    }

'''+m[end:]
loader.write_text(m,encoding="utf-8",newline="\n")
ip=root/"AndroidCompat/src/main/java/xyz/nulldev/androidcompat/pm/InstalledPackage.kt"
m=ip.read_text().replace("import com.googlecode.d2j.dex.Dex2jar\n","").replace("import com.android.apksig.ApkVerifier\n","")
start=m.index("    fun verify(): Boolean")
end=m.index("    companion object",start)
m=m[:start]+'''    fun verify(): Boolean = false

    fun writeIcon() {
        throw UnsupportedOperationException("APK installation is not supported")
    }

    fun writeJar() {
        throw UnsupportedOperationException("APK conversion is not supported")
    }

'''+m[end:]
ip.write_text(m,encoding="utf-8",newline="\n")
controller=root/"AndroidCompat/src/main/java/xyz/nulldev/androidcompat/pm/PackageController.kt"
m=controller.read_text().replace("import net.dongliu.apk.parser.ApkParsers\n","")
start=m.index("    private fun findRoot(")
end=m.index("    fun listInstalled()",start)
m=m[:start]+'''    @Suppress("UNUSED_PARAMETER")
    fun installPackage(apk: File, allowReinstall: Boolean) {
        throw UnsupportedOperationException("APK installation is not supported")
    }

'''+m[end:]
start=m.index("    fun findJarFromApk(")
m=m[:start]+'''    @Suppress("UNUSED_PARAMETER")
    fun findJarFromApk(apkFile: File): File? {
        throw UnsupportedOperationException("APK loading is not supported")
    }
}
'''
controller.write_text(m,encoding="utf-8",newline="\n")
dex=root/"AndroidCompat/src/main/java/dalvik/system/BaseDexClassLoader.java"
m=dex.read_text()
m=m.replace("    private PackageController controller = KoinGlobalHelper.instance(PackageController.class);\n","")
start=m.index("        URL[] urls = Arrays.stream(")
end=m.index("        realClassloader = new URLClassLoader(urls, parent);",start)+len("        realClassloader = new URLClassLoader(urls, parent);")
m=m[:start]+'''        throw new UnsupportedOperationException("Dynamic APK/DEX/JAR loading is not supported");
'''+m[end:]
dex.write_text(m,encoding="utf-8",newline="\n")

# Preserve upstream MPL file header and public ABI, no SQL or extension path fallback.
p=src/"suwayomi/tachidesk/manga/impl/util/source/GetSource.kt"
orig=p.read_text(encoding="utf-8")
head=orig[:orig.index("import ")]
registry=dst/"suwayomi/tachidesk/manga/impl/util/source/GetSource.kt"
registry.parent.mkdir(parents=True,exist_ok=True)
registry.write_text(head+'''import eu.kanade.tachiyomi.source.Source

/** One process per owned Reader session. Nothing is loaded from storage or discovered. */
object GetSource {
    @Volatile private var sourceCache: Map<Long, Source> = emptyMap()
    suspend fun getSourceOrNull(sourceId: Long): Source? = sourceCache[sourceId]
    suspend fun getSourceOrStub(sourceId: Long): Source = getSourceOrNull(sourceId) ?: StubSource(sourceId)
    @Synchronized fun registerSource(sourcePair: Pair<Long, Source>) {
        require(sourcePair.first == sourcePair.second.id)
        val prior = sourceCache[sourcePair.first]
        require(prior == null || prior === sourcePair.second)
        sourceCache = sourceCache + sourcePair
    }
    @Synchronized fun unregisterSource(sourceId: Long) { sourceCache = sourceCache - sourceId }
    @Synchronized fun unregisterAllSources() { sourceCache = sourceCache.filterKeys { it == 0L } }
    /** Replace a known session's same identities as one immutable map publication. */
    @Synchronized fun replaceSessionSources(previousIds: Set<Long>, replacements: List<Source>) {
        val next = replacements.associateBy { it.id }
        require(next.size == replacements.size && next.keys == previousIds && sourceCache.keys == previousIds)
        sourceCache = next
    }
}
''',encoding="utf-8",newline="\n")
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
''',encoding="utf-8",newline="\n")
# Frozen ABI AppInfo requires exact upstream VERSION but no server build plugin.
generated=dst/"suwayomi/tachidesk/server/generated/BuildConfig.kt"
generated.parent.mkdir(parents=True,exist_ok=True)
generated.write_text('package suwayomi.tachidesk.server.generated\nobject BuildConfig { const val VERSION = "v2.4.2373" }\n',encoding="utf-8",newline="\n")
server=(src/"suwayomi/tachidesk/server/ServerSetup.kt").read_text(encoding="utf-8")
match=re.search(r"class ApplicationDirs\([\s\S]*?\n\}\n",server)
check(match is not None,"exact ApplicationDirs source")
dirs=dst/"suwayomi/tachidesk/server/ApplicationDirs.kt"
dirs.write_text(server[:server.index("import ")]+"import xyz.nulldev.ts.config.ApplicationRootDir\n\n"+match.group(),encoding="utf-8",newline="\n")
# Replace, rather than duplicate, the actual Config-module class.
shutil.copyfile(h/"ApplicationRootDir.kt",root/"AndroidCompat/Config/src/main/java/xyz/nulldev/ts/config/ApplicationRootDir.kt")
# Config DTO annotations only, not a server/schema runtime.
sc=root/"server/server-config/build.gradle.kts"; d=sc.read_text()
check(d.count("implementation(libs.graphql.kotlin.scheme)")==1,"exact config compile dependency")
sc.write_text(d.replace("implementation(libs.graphql.kotlin.scheme)","compileOnly(libs.graphql.kotlin.scheme)"),encoding="utf-8",newline="\n")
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
# No copied writable fixture or persisted-JAR scanner: only exact signed input
# admitted by the unchanged hash/signature gate at the start of main.
start=m.index("private fun registryFile()")
end=m.index("private fun loadJar(",start)
m=m[:start]+m[end:]
start=m.index("private fun source(id: Long): HttpSource {")
end=m.index("private fun sha256(file: Path)",start)
m=m[:start]+'''private fun source(id: Long): HttpSource =
    sources[id] as? HttpSource ?: throw ApiError(404, "unknown_source", "Source not admitted to this session")

'''+m[end:]
start=m.index("@Synchronized\nprivate fun install(")
end=m.index("/** Runs a call into extension code",start)
m=m[:start]+m[end:]
m=m.replace("private lateinit var extDir: Path\n","").replace("private val loadedPkgs = ConcurrentHashMap.newKeySet<String>()\n","")
m=m.replace("    listOf(dirs.dataRoot, dirs.extensionsRoot).forEach { File(it).mkdirs() }\n    extDir = Path.of(dirs.extensionsRoot)\n","    check(Files.isDirectory(Path.of(dirs.dataRoot)))\n")
start=m.index('        val ext = install(buildJsonObject {')
end=m.index('        phase = "wire"',start)
m=m[:start]+'''        val absent = dataDir.resolve("must-not-exist.apk")
        val output = dataDir.resolve("must-not-exist.jar")
        val uncreatedPackage = dataDir.resolve("must-not-exist-package")
        check(runCatching { PackageTools.dex2jar(absent, output) }.exceptionOrNull() is UnsupportedOperationException)
        val packageProbe = xyz.nulldev.androidcompat.pm.InstalledPackage(uncreatedPackage.toFile())
        check(!packageProbe.verify())
        check(runCatching { packageProbe.writeJar() }.exceptionOrNull() is UnsupportedOperationException)
        check(runCatching { packageProbe.writeIcon() }.exceptionOrNull() is UnsupportedOperationException)
        val packageController = xyz.nulldev.androidcompat.pm.PackageController()
        check(runCatching { packageController.installPackage(absent.toFile(),true) }.exceptionOrNull() is UnsupportedOperationException)
        check(runCatching { packageController.findJarFromApk(absent.toFile()) }.exceptionOrNull() is UnsupportedOperationException)
        check(runCatching { dalvik.system.BaseDexClassLoader(output.toString(),null,null,ClassLoader.getSystemClassLoader()) }.exceptionOrNull() is UnsupportedOperationException)
        check(!Files.exists(absent) && !Files.exists(output) && !Files.exists(uncreatedPackage))
        val found = declared(fixture)
        check(found.pkg=="tsugi.bench" && found.versionCode==16001)
        val loaded = loadJar(fixture.absolutePathString(),found.className)
        check(loaded.map { it.id }.toSet()==ALLOWED_SOURCES)
        loaded.forEach {
            check(Path.of(it.javaClass.protectionDomain.codeSource.location.toURI()) == fixture)
            check(sources.putIfAbsent(it.id,it)==null)
            GetSource.registerSource(it.id to it)
        }
        check(runBlocking { loaded.all { GetSource.getSourceOrNull(it.id) === it } && GetSource.getSourceOrNull(Long.MIN_VALUE) == null })
        installed[found.pkg] = found.installed(fixture,loaded)
        check(sha256(fixture)==expected)
        check(installed.keys==setOf("tsugi.bench") && sources.keys==ALLOWED_SOURCES)
'''+m[end:]

# Restore preference re-instantiation of ONLY the admitted exact fixture,
# never scan/persist a JAR or instantiate secondary classloaders.
m=m.replace("private val sources = ConcurrentHashMap<Long, Source>()",
            "@Volatile private var sources: Map<Long, Source> = emptyMap()\nprivate lateinit var admittedFixturePath: Path\nprivate lateinit var admittedFixtureSha256: String")
m=m.replace("        val found = declared(fixture)\n", "        admittedFixturePath = fixture\n        admittedFixtureSha256 = expected\n        val found = declared(fixture)\n")
m=m.replace("            check(sources.putIfAbsent(it.id,it)==null)\n","")
m=m.replace("        installed[found.pkg] = found.installed(fixture,loaded)\n",
            "        sources = loaded.associateBy { it.id }\n        check(sources.size == loaded.size)\n        installed[found.pkg] = found.installed(fixture,loaded)\n")
pref_old='''    synchronized(ext) {
        ext.sourceIds.forEach { sources.remove(it) }
        loadedPkgs -= ext.pkg
    }'''
pref_new='''    synchronized(ext) {
        val jar = Path.of(ext.jar)
        check(jar == admittedFixturePath && sha256(jar) == admittedFixtureSha256)
        val replacement = loadJar(jar.absolutePathString(), ext.className)
        val next = replacement.associateBy { it.id }
        check(next.size == replacement.size && next.keys == ext.sourceIds.toSet() && next.keys == sources.keys)
        check(replacement.all { Path.of(it.javaClass.protectionDomain.codeSource.location.toURI()) == admittedFixturePath })
        check(sha256(jar) == admittedFixtureSha256)
        GetSource.replaceSessionSources(ext.sourceIds.toSet(), replacement)
        sources = next
        check(runBlocking { replacement.all { GetSource.getSourceOrNull(it.id) === it } })
    }'''
check(m.count(pref_old)==1,"exact prior preference reload path")
m=m.replace(pref_old,pref_new)

check("rootClass.protectionDomain.codeSource.location == PipeReply::class.java.protectionDomain.codeSource.location" in m,"exact old origin check")
m=m.replace("rootClass.protectionDomain.codeSource.location == PipeReply::class.java.protectionDomain.codeSource.location",
            "rootClass.protectionDomain.codeSource.location == GlobalConfigManager::class.java.protectionDomain.codeSource.location")
path=dst/"mango/host/Main.kt";path.parent.mkdir(parents=True,exist_ok=True);path.write_text(m,encoding="utf-8",newline="\n")
(root/"authored-fixture").mkdir()
for n in ["Synthetic.java","SyntheticFactory.java","verify.py","LICENSE-Mango","NOTICE-Mango","LICENSE-Suwayomi"]:
    shutil.copyfile(h/n,root/"authored-fixture"/n)
# Generate exact upstream default configuration as a build-only helper.
# Do not call server-config-generate's full GraphQL/backup generator.
gen=root/"config-resource-generator"; gen_src=gen/"src/main/kotlin/suwayomi/tachidesk/server/settings/generation"
gen_src.mkdir(parents=True)
shutil.copyfile(up/"server/server-config-generate/src/main/kotlin/suwayomi/tachidesk/server/settings/generation/SettingsConfigFileGenerator.kt",gen_src/"SettingsConfigFileGenerator.kt")
shutil.copyfile(here/"GenerateCompatConfig.kt",gen_src/"GenerateCompatConfig.kt")
shutil.copyfile(here/"config-resource-generator.gradle.kts",gen/"build.gradle.kts")
# No root server application/buildSrc/HTTP server or package manager build.
check(not (root/"server/build.gradle.kts").exists() and not (root/"buildSrc").exists(),"server project accidentally staged")
check(not (dst/"suwayomi/tachidesk/Main.kt").exists(),"server launcher accidentally staged")
paths=[p for p in sorted(root.rglob("*"),key=lambda p:p.as_posix()) if p.is_file()]
(root/"source-inventory.json").write_text(json.dumps({"upstreamCommit":git(up,"rev-parse","HEAD"),"hostCommit":git(host,"rev-parse","HEAD"),"files":[{"path":p.relative_to(root).as_posix(),"bytes":p.stat().st_size,"sha256":hashlib.sha256(p.read_bytes()).hexdigest()} for p in paths]},indent=2),encoding="utf-8",newline="\n")
print("MINIMAL_SOURCE_STAGED",len(paths),"files; no upstream server application")
