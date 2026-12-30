#!/usr/bin/env python3
"""Apply reviewed callback/generic-host delta to exact already-staged JAR-only source.
Run only after prior source inventory/strict lock equality gate. No publisher execution."""
import hashlib,json,pathlib,shutil,sys
project,callback,agent,here=map(lambda p:pathlib.Path(p).resolve(),sys.argv[1:5])
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def need(x,msg):
    if not x:raise ValueError(msg)
p=project/"compat/src/main/kotlin/mango/host/Main.kt"
need(p.is_file(),"exact owned staged host")
s=p.read_text()
def repl(a,b):
    global s
    need(s.count(a)==1,"exact source shape: "+a[:80]);s=s.replace(a,b)
repl("import okhttp3.Request\n","import okhttp3.Request\nimport lab.NestedTransport\nimport lab.TerminalAgent\nimport lab.TerminalHook\n")
repl("private val ALLOWED_SOURCES = setOf(922337203685477000L, -922337203685477000L)","private var ALLOWED_SOURCES = setOf(922337203685477000L, -922337203685477000L)\nprivate var nativeAdmission: NativeAdmission? = null")
repl("private fun serve(input: DataInputStream, output: DataOutputStream) {\n    var previous = 0L","private fun serve(input: DataInputStream, output: DataOutputStream, initialSequence: Long = 0L) {\n    var previous = initialSequence")
repl("check((op == 1 && id == 0L) || (op in setOf(2,3,4,5,7,8,9,10) && id in ALLOWED_SOURCES))","check((op == 1 && id == 0L) || (op in setOf(2,3,4,5,7,8,9,10) && id in ALLOWED_SOURCES && (nativeAdmission == null || nativeAdmission?.requestedSource == id)))")
repl('put("capabilities", JsonArray(listOf(JsonPrimitive("cover-by-manga"))))','put("capabilities", JsonArray(if (nativeAdmission == null) listOf(JsonPrimitive("cover-by-manga")) else emptyList()))\n                    nativeAdmission?.let { put("launchGeneration",it.launchGeneration); put("package",it.pkg) }')
repl('check(body.int("page",0) in 1..2)','check(body.int("page",0) in 1..(if(nativeAdmission==null) 2 else 1000))')
# Preserve exact accepted authored op2 callback. For selected generic source,
# all actual source-owned operation callbacks bind the exact native scope;
# native refuses any route not approved for that operation.
repl('''        val result = try {
            val body = parseBody(bytes)''','''        val nested = op != 1 && (nativeAdmission != null || op == 2)
        val result = try {
            if(nested) NestedTransport.begin(input, output, seq, id, op)
            val body = parseBody(bytes)''')
repl(r'''            3 to "{\"error\":\"source-request-failed\"}".encodeToByteArray()
        }
        output.writeInt''',r'''            3 to "{\"error\":\"source-request-failed\"}".encodeToByteArray()
        } finally {
            if(nested) NestedTransport.end()
        }
        output.writeInt''')
repl('''                    keys(body,setOf("manga"))
                    val manga = body.obj("manga") ?: bad("manga")''','''                    keys(body,setOf("manga"))
                    // Generic provider cover needs exact native owned locator
                    // and reviewed broker; do not infer one from fixture rules.
                    check(nativeAdmission == null)
                    val manga = body.obj("manga") ?: bad("manga")''')
repl('''        check(args.size == 3 && args[0] == "tsugi-fixture-pipe")
        val fixture = Path.of(args[1]).toAbsolutePath()
        val expected = args[2]
        check(expected.matches(Regex("[0-9a-f]{64}")) && Files.size(fixture) in 1L..262144L)
        check(sha256(fixture) == expected)''','''        check(args.size == 3 && args[0] in setOf("tsugi-fixture-callback-pipe","tsugi-native-reader-pipe"))
        val fixture = Path.of(args[1])
        check(fixture.isAbsolute && fixture.normalize()==fixture)
        val expected = args[2]
        val input = DataInputStream(System.`in`)
        if (args[0]=="tsugi-native-reader-pipe") {
            val admission=readNativeAdmission(input)
            verifyNativeSignedJar(fixture,expected,admission)
            nativeAdmission=admission
            ALLOWED_SOURCES=admission.sourceIds
        } else {
            check(expected.matches(Regex("[0-9a-f]{64}")) && Files.size(fixture) in 1L..262144L)
            check(sha256(fixture)==expected)
        }''')
# Generic mode already verifies all signed entries and bounded whole archive.
# Retain original authored verification separately (preserves negative tests).
repl('''        JarFile(fixture.toFile(), true).use { jar ->
            val entries = jar.entries().asSequence().filter { !it.isDirectory && !it.name.startsWith("META-INF/") }.toList()''','''        if(nativeAdmission==null) JarFile(fixture.toFile(), true).use { jar ->
            val entries = jar.entries().asSequence().filter { !it.isDirectory && !it.name.startsWith("META-INF/") }.toList()''')
repl('''        val found = declared(fixture)
        check(found.pkg=="tsugi.bench" && found.versionCode==16001)''','''        val found = declared(fixture)
        val admission=nativeAdmission
        if(admission==null) check(found.pkg=="eu.kanade.tachiyomi.extension.en.tsugilab" && found.versionCode==106001 &&
            found.className=="tsugi.bench.SyntheticFactory")
        else check(found.pkg==admission.pkg && found.versionCode==admission.versionCode &&
            found.versionName==admission.versionName && found.className==admission.entrypoint)''')
repl('''        loaded.forEach {
            check(Path.of(it.javaClass.protectionDomain.codeSource.location.toURI()) == fixture)
            GetSource.registerSource(it.id to it)
        }
        check(runBlocking { loaded.all { GetSource.getSourceOrNull(it.id) === it } && GetSource.getSourceOrNull(Long.MIN_VALUE) == null })''','''        val registryIds=admission?.requestedSource?.let(::setOf) ?: ALLOWED_SOURCES
        loaded.forEach {
            check(Path.of(it.javaClass.protectionDomain.codeSource.location.toURI()) == fixture)
            check(it is HttpSource)
            if(it.id in registryIds) GetSource.registerSource(it.id to it)
        }
        check(runBlocking { loaded.all {
            if(it.id in registryIds) GetSource.getSourceOrNull(it.id) === it else GetSource.getSourceOrNull(it.id)==null
        } })''')
repl('''        GetSource.replaceSessionSources(ext.sourceIds.toSet(), replacement)
        sources = next
        check(runBlocking { replacement.all { GetSource.getSourceOrNull(it.id) === it } })''','''        val registryIds=nativeAdmission?.requestedSource?.let(::setOf) ?: ext.sourceIds.toSet()
        check(replacement.all { it is HttpSource })
        replacement.forEach { TerminalHook.verify((it as HttpSource).client) }
        GetSource.replaceSessionSources(registryIds, replacement.filter { it.id in registryIds })
        sources = next
        check(runBlocking { replacement.all {
            if(it.id in registryIds) GetSource.getSourceOrNull(it.id) === it else GetSource.getSourceOrNull(it.id)==null
        } })''')
repl('''        check(installed.keys==setOf("tsugi.bench") && sources.keys==ALLOWED_SOURCES)
        phase = "wire"
        serve(DataInputStream(System.`in`), wire)''','''        check(installed.keys==setOf(found.pkg) && sources.keys==ALLOWED_SOURCES)
        TerminalAgent.verify()
        for(id in ALLOWED_SOURCES) TerminalHook.verify(source(id).client)
        phase = "wire"
        if(admission!=null) {
            val reply = PipeReply()
            reply.json(buildJsonObject {
                put("sources",JsonArray(installed.values.flatMap { it.sources }))
                put("capabilities",JsonArray(emptyList()))
                put("launchGeneration",admission.launchGeneration);put("package",admission.pkg)
            })
            check(reply.kind==1 && reply.payload.size<=MAX_JSON)
            wire.writeInt(19+reply.payload.size);wire.writeByte(2);wire.writeByte(1)
            wire.writeLong(admission.sequence);wire.writeLong(0);wire.writeByte(1)
            wire.write(reply.payload);wire.flush()
            if(admission.requestedSource!=null) serve(input,wire,admission.sequence) else check(input.read()==-1)
        } else serve(input,wire)''')
p.write_bytes(s.encode())
# Upstream already loads the class without initializing it. Before the
# constructor (which initializes it), bind that exact class to the one
# immutable native-admitted JAR and expected loader. Refuse parent/system
# class shadowing, arbitrary entry types and any changed loader URLs.
loader=project/"compat/src/main/kotlin/suwayomi/tachidesk/manga/impl/util/PackageTools.kt"
ld=loader.read_text()
old_loader='''            val classToLoad = Class.forName(className, false, classLoader)

            jarLoaderMap[jarPath] = classLoader

            return classToLoad.getDeclaredConstructor().newInstance()'''
new_loader='''            val classToLoad = Class.forName(className, false, classLoader)

            check(jar.isAbsolute && jar.normalize() == jar)
            check(classLoader.javaClass == ChildFirstURLClassLoader::class.java)
            check(classLoader.getURLs().size == 1 && classLoader.getURLs()[0].toExternalForm() == jar.toUri().toURL().toExternalForm())
            check(classToLoad.classLoader === classLoader && classToLoad.name == className)
            val origin = classToLoad.protectionDomain.codeSource?.location ?: error("Missing source class origin")
            check(origin.protocol == "file" && Path.of(origin.toURI()).toAbsolutePath().normalize() == jar)
            check(eu.kanade.tachiyomi.source.Source::class.java.isAssignableFrom(classToLoad) ||
                eu.kanade.tachiyomi.source.SourceFactory::class.java.isAssignableFrom(classToLoad))
            jarLoaderMap[jarPath] = classLoader

            return classToLoad.getDeclaredConstructor().newInstance()'''
need(ld.count(old_loader)==1,"exact non-initializing upstream entrypoint loader")
loader.write_bytes(ld.replace(old_loader,new_loader).encode())
q=p.parent/"NativeAdmission.kt";need(not q.exists(),"new native admission source");shutil.copyfile(here/"NativeAdmission.kt",q)
# Exact previously reviewed authored callback source only. No publisher.
for n in ["Synthetic.java","SyntheticFactory.java"]:
    shutil.copyfile(callback/n,project/"authored-fixture"/n)
build=project/"compat/build.gradle.kts";b=build.read_text()
needle="dependencies {\n"
need(b.count(needle)==1,"exact Gradle dependency block")
# Compile-only fixed native-built agent. The existing strict runtime graph
# stays unchanged; artifact assembly adds one exact agent definition.
d=project/"callback-agent";d.mkdir();shutil.copyfile(agent,d/"agent.jar")
build.write_bytes(b.replace(needle,needle+'    compileOnly(files(rootProject.file("callback-agent/agent.jar")))\n').encode())
receipt={"format":1,"priorSourceInventorySha256":sha(project/"source-inventory.json"),"files":[{"path":str(f.relative_to(project)),"sha256":sha(f)} for f in [p,q,loader,build,d/"agent.jar",project/"authored-fixture/Synthetic.java",project/"authored-fixture/SyntheticFactory.java"]]}
(project/"callback-overlay-receipt.json").write_text(json.dumps(receipt,sort_keys=True,indent=2),encoding="utf-8",newline="\n")
print("CALLBACK_SOURCE_OWNED_OVERLAY_STAGED",len(receipt["files"]),flush=True)
