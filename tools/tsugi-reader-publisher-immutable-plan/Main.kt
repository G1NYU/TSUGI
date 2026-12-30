// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 the Mango contributors.
// TSUGI private reviewed publisher fixture execution candidate; not a production route.
// Derived from exact authored V2 host b4f448f54e3aafd856021795a79729e03afcc0ac.
// Mango extension host.
//
// TSUGI research adaptation of Mango bf76f3514c1385195b56f04f364afd60b74418f1.
// Authored-fixture-only binary stdio protocol; no HTTP listener. The runtime's classes (Android
// compatibility layer, source API, network stack, loaders) are used as a library from
// a stripped copy of its release jar; nothing of its server is started.

package mango.host

import android.os.Looper
import android.webkit.WebView
import ch.qos.logback.classic.Level
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.FileDescriptor
import java.io.FileOutputStream
import java.io.OutputStream
import java.io.PrintStream
import java.util.jar.JarFile
import eu.kanade.tachiyomi.App
import eu.kanade.tachiyomi.createAppModule
import eu.kanade.tachiyomi.source.Source
import eu.kanade.tachiyomi.source.SourceFactory
import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.MangasPage
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.source.model.UpdateStrategy
import eu.kanade.tachiyomi.source.online.HttpSource
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.floatOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import org.bouncycastle.jce.provider.BouncyCastleProvider
import org.koin.core.context.startKoin
import org.koin.dsl.module
import org.slf4j.Logger
import org.slf4j.LoggerFactory
import suwayomi.tachidesk.manga.impl.util.AndroidManifestParser
import suwayomi.tachidesk.manga.impl.util.PackageTools
import suwayomi.tachidesk.manga.impl.util.ChildFirstURLClassLoader
import lab.NestedTransport
import suwayomi.tachidesk.server.ApplicationDirs
import suwayomi.tachidesk.server.ServerConfig
import suwayomi.tachidesk.server.util.ConfigTypeRegistration
import xyz.nulldev.androidcompat.AndroidCompat
import xyz.nulldev.androidcompat.AndroidCompatInitializer
import xyz.nulldev.androidcompat.androidCompatModule
import xyz.nulldev.androidcompat.webkit.KcefWebViewProvider
import xyz.nulldev.ts.config.GlobalConfigManager
import xyz.nulldev.ts.config.configManagerModule
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.security.Security
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.ZipFile
import kotlin.concurrent.thread
import kotlin.io.path.absolutePathString
import kotlin.system.exitProcess


/** The largest picture passed on, in bytes. The core reads no more than this either. */
private const val MAX_IMAGE = 1 shl 20
private val PKG_NAME = Regex("[A-Za-z0-9_.]+")

private class ApiError(
    val status: Int,
    val code: String,
    message: String,
) : Exception(message)

private var callTimeoutMs = 60_000L
private val sources = ConcurrentHashMap<Long, Source>()
private val webViewWanted = false


// ---------- JSON helpers ----------

private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull

private fun JsonObject.int(
    key: String,
    default: Int,
): Int = (this[key] as? JsonPrimitive)?.intOrNull ?: default

private fun JsonObject.bool(
    key: String,
    default: Boolean,
): Boolean = (this[key] as? JsonPrimitive)?.booleanOrNull ?: default

private fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject

private fun bad(what: String): Nothing = throw ApiError(400, "bad_request", "Missing or invalid field: $what")

private fun mangaJson(m: SManga): JsonObject =
    buildJsonObject {
        put("url", runCatching { m.url }.getOrDefault(""))
        put("title", runCatching { m.title }.getOrDefault(""))
        put("artist", m.artist)
        put("author", m.author)
        put("description", m.description)
        put("genre", m.genre)
        put("status", m.status)
        put("thumbnailUrl", m.thumbnail_url)
        put("updateStrategy", m.update_strategy.name)
        put("initialized", m.initialized)
        put("memo", runCatching { m.memo }.getOrDefault(JsonObject(emptyMap())))
    }

private fun mangaFrom(o: JsonObject): SManga =
    SManga.create().apply {
        url = o.str("url") ?: bad("manga.url")
        title = o.str("title") ?: ""
        artist = o.str("artist")
        author = o.str("author")
        description = o.str("description")
        genre = o.str("genre")
        status = o.int("status", 0)
        thumbnail_url = o.str("thumbnailUrl")
        update_strategy = runCatching { UpdateStrategy.valueOf(o.str("updateStrategy")!!) }.getOrDefault(UpdateStrategy.ALWAYS_UPDATE)
        initialized = o.bool("initialized", false)
        o.obj("memo")?.let { memo = it }
    }

private fun chapterJson(c: SChapter): JsonObject =
    buildJsonObject {
        put("url", runCatching { c.url }.getOrDefault(""))
        put("name", runCatching { c.name }.getOrDefault(""))
        put("dateUpload", c.date_upload)
        put("chapterNumber", c.chapter_number)
        put("scanlator", c.scanlator)
        put("memo", runCatching { c.memo }.getOrDefault(JsonObject(emptyMap())))
    }

private fun chapterFrom(o: JsonObject): SChapter =
    SChapter.create().apply {
        url = o.str("url") ?: bad("chapter.url")
        name = o.str("name") ?: ""
        date_upload = (o["dateUpload"] as? JsonPrimitive)?.longOrNull ?: 0L
        chapter_number = (o["chapterNumber"] as? JsonPrimitive)?.floatOrNull ?: -1f
        scanlator = o.str("scanlator")
        o.obj("memo")?.let { memo = it }
    }

private fun pageJson(p: Page): JsonObject =
    buildJsonObject {
        put("index", p.index)
        put("url", p.url)
        put("imageUrl", p.imageUrl)
    }

private fun pageFrom(o: JsonObject): Page = Page(o.int("index", 0), o.str("url") ?: "", o.str("imageUrl"))

private fun mangasPageJson(page: MangasPage): JsonObject =
    buildJsonObject {
        put("mangas", JsonArray(page.mangas.map(::mangaJson)))
        put("hasNextPage", page.hasNextPage)
    }

private fun sourceJson(s: Source): JsonObject =
    buildJsonObject {
        put("id", s.id.toString())
        put("name", s.name)
        put("lang", s.lang)
        (s as? HttpSource)?.let { put("baseUrl", runCatching { it.baseUrl }.getOrDefault("")) }
        put("supportsLatest", s.supportsLatest)
    }

// ---------- runtime ----------

/** The part of the runtime's start-up that extensions depend on, and nothing else. */
private fun initRuntime(dataDir: Path) {
    (LoggerFactory.getLogger(Logger.ROOT_LOGGER_NAME) as ch.qos.logback.classic.Logger).level = Level.WARN
    System.setProperty("suwayomi.tachidesk.config.server.rootDir", dataDir.absolutePathString())

    System.setProperty("suwayomi.tachidesk.config.server.flareSolverrEnabled", "false")

    // Android ships BouncyCastle's ciphers; some sources ask for ones the JVM lacks, such as AES/CBC/ZEROBYTEPADDING.
    Security.addProvider(BouncyCastleProvider())
    // The JS engine runs interpreted on a stock JVM, which is enough for the short scripts sources run.
    System.setProperty("polyglot.engine.WarnInterpreterOnly", "false")

    thread(name = "android-main-looper") {
        @Suppress("DEPRECATION")
        Looper.prepareMainLooper()
        Looper.loop()
    }

    System.setProperty("suwayomi.tachidesk.config.server.kcefEnabled", webViewWanted.toString())

    ConfigTypeRegistration.registerCustomTypes()
    GlobalConfigManager.registerModule(ServerConfig.register { GlobalConfigManager.config })

    val dirs = ApplicationDirs()
    listOf(dirs.dataRoot, dirs.extensionsRoot).forEach { File(it).mkdirs() }

    val app = App()
    startKoin {
        modules(
            createAppModule(app),
            androidCompatModule(),
            configManagerModule(),
            module {
                single { dirs }
                single<KcefWebViewProvider.InitBrowserHandler> { object : KcefWebViewProvider.InitBrowserHandler {
                    override fun init(provider: KcefWebViewProvider) = Unit
                } }
            },
        )
    }
    AndroidCompatInitializer().init()
    AndroidCompat().startApp(app)
    prepareWebView()
}

// No WebView/solver fallback or optional browser download in the reviewed fixture.
private fun prepareWebView() {
    WebView.setProviderFactory { _ -> throw IllegalStateException("WebView unavailable in reviewed fixture") }
}

// Explicit reviewed immutable JAR only; no writable registry or install path.
private const val REVIEWED_PUBLISHER_EXECUTION_ENABLED = true
private data class Reviewed(val name:String,val id:Long,val base:String,val pkg:String,val sha:String,val size:Long,val entries:Int,val signed:Int,val classes:Int,val code:Int,val version:String,val warning:Int)
private val reviewed = mapOf(
    "baetoon" to Reviewed("Baetoon",6907136690809864188L,"https://baetoon.com","eu.kanade.tachiyomi.extension.en.baetoon","2d6134afb1bbcf90a1c3c0f96ab5d4f9d430727c39ea12d64f365f57e41b1458",205914,143,140,133,106001,"1.6.1",0),
    "mangarawclub" to Reviewed("MangaGeko",734865402529567092L,"https://www.mgeko.cc","eu.kanade.tachiyomi.extension.en.mangarawclub","3159dccfb0f8d509ec914915145426ee15fe08fdab4b792ad6087043756c891d",165995,122,119,112,106003,"1.6.3",1)
)
private lateinit var selected:Reviewed
private const val PUBLISHER_CERT = "9add655a78e96c4ec7a53ef89dccb557cb5d767489fac5e785d671a5a75d4da2"
private const val PUBLISHER_CLASS = "keiyoushi.source.Generated"
private val ACTIVE_SOURCE get()=selected.id
private val REVIEWED_SOURCES get()=listOf(ACTIVE_SOURCE)
private val SIGNATURE_ENTRIES = setOf("META-INF/MANIFEST.MF","META-INF/CERT.SF","META-INF/CERT.RSA")
private fun sha256(file: Path): String =
    MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file)).joinToString("") { "%02x".format(it) }

private fun verifyImmutableJar(jar: Path) {
    // The native controller supplies and holds the exact immutable RX JAR.
    // These checks are defense in depth and never a replacement for native
    // detached admission, protected stage ACL, or pre-resume Job/AC ownership.
    check(jar.isAbsolute && jar.normalize() == jar && Files.isRegularFile(jar) && !Files.isSymbolicLink(jar))
    check(Files.size(jar) == selected.size && sha256(jar) == selected.sha)
    JarFile(jar.toFile(),true).use { archive ->
        val attrs = archive.manifest?.mainAttributes ?: error("Manifest required")
        for (key in listOf("Class-Path","Premain-Class","Agent-Class","Launcher-Agent-Class","Main-Class"))
            check(attrs.getValue(key) == null)
        val rows=archive.entries().asSequence().toList()
        check(rows.size==selected.entries && rows.map { it.name }.toSet().size==selected.entries)
        var signed=0;var classes=0;var total=0L
        for (entry in rows) {
            val name=entry.name
            // Whole JAR only: signed case-distinct class names are legitimate.
            check(name.isNotEmpty() && !name.startsWith("/") && !name.contains('\\') && !name.contains(':') &&
                name.trimEnd('/').split('/').none { it.isEmpty() || it=="." || it==".." })
            check(listOf(".exe",".dll",".so",".dylib",".dex",".jar").none { name.lowercase().endsWith(it) })
            if (entry.isDirectory || name in SIGNATURE_ENTRIES) continue
            archive.getInputStream(entry).use {
                val n=it.readNBytes((1 shl 20)+1).size
                check(n <= (1 shl 20))
                total+=n.toLong();check(total<=16L*1024*1024)
            }
            val signers=entry.codeSigners ?: error("Unsigned publisher entry")
            check(signers.size==1)
            val cert=signers[0].signerCertPath.certificates.first()
            val fingerprint=MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02x".format(it) }
            check(fingerprint==PUBLISHER_CERT)
            signed++;if(name.endsWith(".class"))classes++
        }
        check(signed==selected.signed && classes==selected.classes)
    }
}
private fun exactClassOrigin(clazz: Class<*>,loader: ChildFirstURLClassLoader,jar: Path) {
    check(clazz.classLoader===loader)
    val from=clazz.protectionDomain.codeSource?.location ?: error("Publisher class origin missing")
    check(Path.of(from.toURI()).toAbsolutePath().normalize()==jar)
}
private fun loadReviewedPublisher(jar: Path): List<Source> {
    check(REVIEWED_PUBLISHER_EXECUTION_ENABLED)
    verifyImmutableJar(jar)
    val found=declared(jar)
    check(found.pkg==selected.pkg && found.className==PUBLISHER_CLASS && found.versionCode==selected.code &&
        found.versionName==selected.version && found.lib=="1.6" && found.contentWarning==selected.warning)
    // Mirror pinned PackageTools loader's exact single-URL ABI without
    // its writable extension-directory install or registry reconstruction.
    check(PackageTools.jarLoaderMap.isEmpty())
    val path=jar.absolutePathString()
    val loader=ChildFirstURLClassLoader(arrayOf(jar.toUri().toURL()))
    try {
        check(loader.getURLs().size==1 && Path.of(loader.getURLs()[0].toURI()).toAbsolutePath().normalize()==jar)
        val clazz=Class.forName(PUBLISHER_CLASS,false,loader)
        // Class.forName(false) has not invoked the constructor or static
        // initializer. Check actual system-first resolution origin first.
        exactClassOrigin(clazz,loader,jar)
        check(SourceFactory::class.java.isAssignableFrom(clazz)||Source::class.java.isAssignableFrom(clazz))
        PackageTools.jarLoaderMap[path]=loader
        val instance=clazz.getDeclaredConstructor().newInstance()
        val loaded=if(instance is SourceFactory) instance.createSources() else listOf(instance as Source)
        check(loaded.size==1 && loaded.single().id==ACTIVE_SOURCE)
        check(loaded.all { it.name==selected.name && it.lang=="en" })
        loaded.forEach {
            check(it is HttpSource)
            exactClassOrigin(it.javaClass,loader,jar)
        }
        check(PackageTools.jarLoaderMap.size==1 && PackageTools.jarLoaderMap[path]===loader)
        check((loaded.single() as HttpSource).baseUrl==selected.base)
        return loaded
    } catch (e:Throwable) {
        PackageTools.jarLoaderMap.remove(path)
        runCatching { loader.close() }
        throw e
    }
}
private fun source(id:Long):HttpSource {
    check(id==ACTIVE_SOURCE)
    return sources[id] as? HttpSource ?: error("Inactive reviewed source")
}

/** What a jar's manifest says of the extension in it. */
private class Declared(
    val pkg: String,
    val className: String,
    val versionName: String,
    val versionCode: Int,
    val name: String,
    val lib: String,
    val contentWarning: Int,
)

private fun declared(jar: Path): Declared {
    val manifest =
        ZipFile(jar.toFile()).use { zip ->
            val entry = zip.getEntry("AndroidManifest.xml") ?: throw ApiError(422, "bad_extension", "No AndroidManifest.xml in the jar")
            zip.getInputStream(entry).use { AndroidManifestParser.parse(it) }
        }
    val pkg = manifest.packageName
    if (!PKG_NAME.matches(pkg)) throw ApiError(422, "bad_extension", "Unsafe package name")
    val meta = manifest.application?.metaData.orEmpty()

    fun meta(name: String): String? = meta.firstOrNull { it.name == name }?.value?.trim()
    val className = meta("tachiyomi.extension.class") ?: throw ApiError(422, "bad_extension", "No extension class declared")
    val versionName = manifest.versionName ?: throw ApiError(422, "bad_extension", "No version name")
    return Declared(
        pkg = pkg,
        className = if (className.startsWith(".")) pkg + className else className,
        versionName = versionName,
        versionCode = manifest.versionCode ?: 0,
        name = meta("tachiyomix.name") ?: manifest.application?.label?.substringAfter("Tachiyomi: ") ?: pkg,
        lib = meta("tachiyomix.extensionLib")?.takeUnless { it == "0" } ?: versionName.substringBeforeLast('.'),
        contentWarning = meta("tachiyomix.contentWarning")?.toIntOrNull() ?: meta("tachiyomi.extension.nsfw")?.toIntOrNull() ?: 0,
    )
}

/** Runs a call into extension code with a time limit and maps its failures. */
private fun <T> call(block: suspend () -> T): T =
    try {
        runBlocking { withTimeout(callTimeoutMs) { block() } }
    } catch (e: ApiError) {
        throw e
    } catch (e: TimeoutCancellationException) {
        throw ApiError(504, "timeout", "The source did not answer in time")
    } catch (e: LinkageError) {
        throw ApiError(501, "needs_optional_module", "This source needs a module that is not installed: ${e.message}")
    } catch (e: Throwable) {
        // The reader gets a sentence; the log keeps where it failed, for a bug report.
        System.err.println("a source failed: ${e.stackTraceToString().lines().take(24).joinToString("\n")}")
        throw ApiError(502, "source_error", told(e))
    }

/**
 * A source's failure in words for the reader. The runtime wraps a site's error status in
 * exceptions whose message is the class name and "HTTP error <n>", and when the solver turns
 * a check down it keeps only the solver's own status, dropping the reason.
 */
private fun told(e: Throwable): String {
    val chain = generateSequence(e) { it.cause }.take(8).toList()
    val http = chain.firstOrNull { it.javaClass.simpleName == "HttpException" }
        ?: return e.message ?: e.javaClass.simpleName
    if (http.stackTrace.any { it.className.endsWith(".CFClearance") }) {
        return "The site's Cloudflare check stopped this request and the solver could not get past it. The site may be blocking this server."
    }
    val status = http.message?.let { Regex("""\d{3}""").find(it)?.value }
    return if (status != null) "The site answered HTTP $status" else "The site answered with an error"
}

// ---------- owned anonymous stdio transport ----------
// This isolated entrypoint cannot consume registry files or arbitrary extension
// paths supplied through the pipe. A single build-owned, signed fixture is
// admitted by immutable launcher arguments before inventory is served.
private const val PIPE_VERSION = 2
private const val MAX_REQUEST = 65536
private const val MAX_JSON = 2 shl 20
private class PipeReply {
    var kind = 0
        private set
    var payload = ByteArray(0)
        private set
    fun json(body: JsonElement) {
        check(kind == 0)
        val bytes = body.toString().encodeToByteArray()
        check(bytes.size in 1..MAX_JSON)
        kind = 1
        payload = bytes
    }
    fun image(bytes: ByteArray) {
        check(kind == 0 && bytes.size in 1..MAX_IMAGE)
        kind = 2
        payload = bytes
    }
}
private fun send(ex: PipeReply, status: Int, body: JsonElement) {
    check(status == 200)
    ex.json(body)
}
private fun routeSource(
    ex: PipeReply,
    method: String,
    id: Long,
    action: String,
    body: JsonObject,
) {
    if (method != "POST") throw ApiError(404, "not_found", "No such endpoint")

    val src = source(id)
    val page = body.int("page", 1)

    when (action) {
        "popular" -> {
            send(ex, 200, mangasPageJson(call { src.getPopularManga(page) }))
        }

        "latest" -> {
            send(ex, 200, mangasPageJson(call { src.getLatestUpdates(page) }))
        }

        "search" -> {
            val changes = body["filters"]?.let { it as? JsonArray ?: bad("filters") }.orEmpty()
            val found =
                call {
                    // KeiSource getFilterList launches asynchronous dynamic filter lookups.
                    // The reviewed fixture exercises actual search with no filters only.
                    check(changes.isEmpty())
                    src.getSearchManga(page, body.str("query") ?: "", FilterList())
                }
            send(ex, 200, mangasPageJson(found))
        }

        "manga" -> {
            val manga = mangaFrom(body.obj("manga") ?: bad("manga"))
            val known = (body["chapters"] as? JsonArray).orEmpty().map { chapterFrom(it.jsonObject) }
            val update = call { src.getMangaUpdate(manga, known, body.bool("fetchDetails", true), body.bool("fetchChapters", true)) }
            send(
                ex,
                200,
                buildJsonObject {
                    put("manga", mangaJson(update.manga))
                    put("chapters", JsonArray(update.chapters.map(::chapterJson)))
                    // The title's page on the source's site, which only the source knows how to make.
                    put("webUrl", runCatching { src.getMangaUrl(update.manga) }.getOrNull())
                },
            )
        }

        "pages" -> {
            val chapter = chapterFrom(body.obj("chapter") ?: bad("chapter"))
            send(ex, 200, buildJsonObject { put("pages", JsonArray(call { src.getPageList(chapter) }.map(::pageJson))) })
        }

        "image" -> {
            val target = pageFrom(body.obj("page") ?: bad("page"))
            val response = call {
                if (target.imageUrl.isNullOrEmpty()) target.imageUrl = src.getImageUrl(target)
                src.getImage(target)
            }
            response.use { r ->
                // Read whole before anything is answered: a source that breaks off half way is an
                // error then. Passed on as it comes, it would end as a complete, shorter picture.
                val bytes = call { r.body.byteStream().readNBytes(MAX_IMAGE + 1) }
                if (bytes.isEmpty()) throw ApiError(502, "source_error", "The source sent an empty picture")
                if (bytes.size > MAX_IMAGE) throw ApiError(502, "source_error", "The picture is larger than Mango reads")
                ex.image(bytes)
            }
        }

        else -> {
            throw ApiError(404, "not_found", "No such endpoint")
        }
    }
}


private fun parseBody(bytes: ByteArray): JsonObject {
    if (bytes.isEmpty()) return JsonObject(emptyMap())
    return runCatching { Json.parseToJsonElement(bytes.decodeToString(throwOnInvalidSequence = true)).jsonObject }
        .getOrElse { bad("body") }
}
private fun keys(body: JsonObject, permitted: Set<String>) {
    if (!permitted.containsAll(body.keys)) bad("unexpected field")
}
private fun serve(input: DataInputStream, output: DataOutputStream) {
    var previous = 0L
    while (true) {
        val first = input.read()
        if (first < 0) return
        val length = (first shl 24) or (input.readUnsignedByte() shl 16) or
            (input.readUnsignedByte() shl 8) or input.readUnsignedByte()
        check(length in 18..MAX_REQUEST)
        val version = input.readUnsignedByte()
        val op = input.readUnsignedByte()
        val seq = input.readLong()
        val id = input.readLong()
        check(version == PIPE_VERSION && seq > previous)
        previous = seq
        check((op == 1 && id == 0L) || (op in setOf(2,3,4,5) && id == ACTIVE_SOURCE))
        val bytes = ByteArray(length - 18)
        input.readFully(bytes)
        val reply = PipeReply()
        var scope=false
        val result = try {
            if(op!=1){NestedTransport.begin(input,output,seq,id,op);scope=true}
            val body = parseBody(bytes)
            when(op) {
                1 -> { keys(body, emptySet()); reply.json(buildJsonObject {
                    put("sources", JsonArray(REVIEWED_SOURCES.map { sourceJson(sources[it] ?: error("Missing reviewed source")) }))
                }) }
                2 -> {
                    keys(body, setOf("mode","page","query","filters"))
                    val mode = body.str("mode") ?: bad("mode")
                    check(mode in setOf("popular","search"))
                    check(body.int("page",0) in 1..2)
                    check((body.str("query") ?: "").length <= 1200)
                    routeSource(reply, "POST", id, mode, body)
                }
                3 -> { keys(body, setOf("manga","chapters","fetchDetails","fetchChapters")); routeSource(reply,"POST",id,"manga",body) }
                4 -> { keys(body,setOf("chapter")); routeSource(reply,"POST",id,"pages",body) }
                5 -> { keys(body,setOf("page","cover")); 
                    // Actual source page request uses the fixed native nested broker terminal;
                    // only reviewed synthetic fixture response data, never a socket.
                    check(body.obj("page") != null && !body.containsKey("cover"))
                    routeSource(reply,"POST",id,"image",body)
                }
            }
            check(reply.kind in 1..2)
            reply.kind to reply.payload
        } catch (_: Exception) {
            // No exception text, URLs, credentials, or runtime logs leave the host.
            3 to "{\"error\":\"source-request-failed\"}".encodeToByteArray()
        } finally {
            if(scope)NestedTransport.end()
        }
        output.writeInt(19 + result.second.size)
        output.writeByte(PIPE_VERSION); output.writeByte(op)
        output.writeLong(seq); output.writeLong(id); output.writeByte(result.first)
        output.write(result.second); output.flush()
    }
}
private fun verifyFixtureSettings(root:Path) {
    val manga=selected.name=="MangaGeko"
    val allowed=if(manga)setOf("tmp","profile","settings") else setOf("tmp","profile")
    val names=Files.list(root).use { stream -> stream.map { it.fileName.toString() }.toList().toSet() }
    check(names==allowed)
    for (name in allowed) { val path=root.resolve(name);check(Files.isDirectory(path) && !Files.isSymbolicLink(path)) }
    if(manga){
        val settings=root.resolve("settings")
        val file=settings.resolve("source_"+ACTIVE_SOURCE+".xml")
        check(Files.list(settings).use { it.map { p->p.fileName.toString() }.toList() }==listOf(file.fileName.toString()))
        check(Files.isRegularFile(file) && !Files.isSymbolicLink(file) && Files.size(file)<=4096)
        val expected="<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"+
            "<!DOCTYPE properties SYSTEM \"http://java.sun.com/dtd/properties.dtd\">\n"+
            "<properties><entry key=\"pref_hide_nsfw\">true</entry></properties>"
        check(Files.readString(file)==expected)
    }
}
fun main(args: Array<String>) {
    // Keep protocol stdout independent of runtime/extension println or logging.
    val wire = DataOutputStream(FileOutputStream(FileDescriptor.out))
    System.setOut(PrintStream(OutputStream.nullOutputStream()))
    val diagnostics = PrintStream(FileOutputStream(FileDescriptor.err))
    System.setErr(PrintStream(OutputStream.nullOutputStream()))
    var phase = "admission"
    try {
        // This dedicated test mode is built only by the separately approved
        // private fixture workflow; no normal application route.
        check(REVIEWED_PUBLISHER_EXECUTION_ENABLED)
        check(args.size==4 && args[0]=="tsugi-publisher-reviewed-fixture-pipe")
        selected=reviewed[args[1]] ?: error("Unknown fixed case")
        check(args[3]==selected.sha)
        val fixture=Path.of(args[2])
        verifyImmutableJar(fixture)
        val dataDir = Path.of(System.getenv("MANGO_HOST_DATA") ?: error("private fixture directory required"))
        check(dataDir.isAbsolute && dataDir.normalize() == dataDir && Files.isDirectory(dataDir))
        // Only MangaGeko receives one exact authored safe_mode preference; no credentials or prior profile.
        verifyFixtureSettings(dataDir)
        System.setProperty("suwayomi.tachidesk.config.server.rootDir", dataDir.absolutePathString())
        // Exact ABI and origin of the tiny MPL override, before any runtime configuration.
        val rootClass = Class.forName("xyz.nulldev.ts.config.ApplicationRootDirKt")
        check(rootClass.protectionDomain.codeSource.location == PipeReply::class.java.protectionDomain.codeSource.location)
        val rootGetter = rootClass.getMethod("getApplicationRootDir")
        check(rootGetter.returnType == String::class.java && java.lang.reflect.Modifier.isStatic(rootGetter.modifiers))
        check(rootGetter.invoke(null) == dataDir.absolutePathString())
        callTimeoutMs = 5_000L
        phase = "runtime-init"
        initRuntime(dataDir)
        phase = "reviewed-loader"
        val loaded=loadReviewedPublisher(fixture)
        loaded.forEach { sources[it.id]=it }
        check(sources.keys==REVIEWED_SOURCES.toSet())
        phase = "wire"
        serve(DataInputStream(System.`in`), wire)
        exitProcess(0)
    } catch (e: Throwable) {
        diagnostics.println("TSUGI fixture host stopped: $phase (${e.javaClass.simpleName})")
        generateSequence(e) { it.cause }.take(4).forEach { cause ->
            diagnostics.println(cause.javaClass.name + " " + cause.stackTrace.take(4).joinToString(" ") { it.className+"."+it.methodName+":"+it.lineNumber })
        }
        diagnostics.flush()
        exitProcess(2)
    }
}
