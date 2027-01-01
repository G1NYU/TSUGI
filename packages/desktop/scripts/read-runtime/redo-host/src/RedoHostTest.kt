package org.tsugi.reader.redo.host

import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.net.InetAddress
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.koitharu.kotatsu.parsers.DirectParsersAccess
import org.koitharu.kotatsu.parsers.core.ParsersBundleImpl
import java.io.IOException
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList

/** All HTTP is intercepted with original synthetic data. No live site is called. */
@OptIn(DirectParsersAccess::class)
internal class RedoHostTest {
    private val mangaA = "10000000-0000-4000-8000-000000000001"
    private val mangaB = "10000000-0000-4000-8000-000000000002"
    private val mangaC = "10000000-0000-4000-8000-000000000003"
    private val chapterA = "20000000-0000-4000-8000-000000000001"
    private val png = Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAHUlEQVR4nGOsqF3FQApgIkn1qIZRDaMaRjWQrAEA4jkBz8UryC4AAAAASUVORK5CYII=")
    private val requests = CopyOnWriteArrayList<String>()
    @Volatile private var badPage = false
    @Volatile private var failDetails = false
    private var chapterNumber = "1"
    private var chapterTitle = "Original chapter"

    private fun manga(id: String, title: String): JSONObject = JSONObject()
        .put("id", id).put("type", "manga")
        .put("attributes", JSONObject().put("title", JSONObject().put("en", title))
            .put("altTitles", JSONArray()).put("description", JSONObject().put("en", "<p>Original fixture description.</p>"))
            .put("tags", JSONArray()).put("status", "completed").put("contentRating", "safe"))
        .put("relationships", JSONArray().put(JSONObject().put("type", "cover_art")
            .put("id", "30000000-0000-4000-8000-000000000001")
            .put("attributes", JSONObject().put("fileName", "original-cover.jpg"))))

    private fun feed(): JSONObject = JSONObject().put("result", "ok").put("total", 1)
        .put("data", JSONArray().put(JSONObject().put("id", chapterA)
            .put("attributes", JSONObject().put("title", chapterTitle).put("chapter", chapterNumber)
                .put("volume", "1").put("translatedLanguage", "en")
                .put("externalUrl", JSONObject.NULL).put("publishAt", "2026-01-01T00:00:00+00:00"))
            .put("relationships", JSONArray())))

    private fun json(body: JSONObject): ResponseBody = body.toString().toResponseBody("application/json".toMediaType())

    private val fixture = Interceptor { chain ->
        val request = chain.request()
        val url = request.url
        requests.add(url.encodedPath + "?" + (url.query ?: ""))
        if (!url.isHttps || request.method != "GET") throw IOException("Unexpected fixture request")
        val body = when {
            url.host == "api.mangadex.org" && url.encodedPath == "/manga" -> {
                val rows = when (url.queryParameter("offset")) {
                    "0" -> JSONArray().put(manga(mangaA, "Original A")).put(manga(mangaB, "Original B"))
                    "2" -> JSONArray().put(manga(mangaB, "Original B")).put(manga(mangaC, "Original C"))
                    "4" -> JSONArray()
                    else -> throw IOException("Unexpected catalogue offset")
                }
                json(JSONObject().put("data", rows))
            }
            url.host == "api.mangadex.org" && url.encodedPath == "/manga/$mangaA" -> {
                if (failDetails) throw IOException("Original detail failure")
                json(JSONObject().put("data", manga(mangaA, "Original A")))
            }
            url.host == "api.mangadex.org" && url.encodedPath == "/manga/$mangaA/feed" -> json(feed())
            url.host == "api.mangadex.org" && url.encodedPath == "/at-home/server/$chapterA" ->
                json(JSONObject().put("baseUrl", "https://fixture.invalid")
                    .put("chapter", JSONObject().put("hash", "original-fixture")
                        .put("data", JSONArray().put("page.png")).put("dataSaver", JSONArray().put("page.png"))))
            url.host == "uploads.mangadex.org" &&
                url.encodedPath.matches(Regex("/covers/[0-9a-f-]{36}/original-cover\\.jpg\\.256\\.jpg")) ->
                png.toResponseBody("image/png".toMediaType())
            url.host == "fixture.invalid" && url.encodedPath == "/data/original-fixture/page.png" ->
                (if (badPage) "not an image".toByteArray() else png).toResponseBody("image/png".toMediaType())
            else -> throw IOException("Unexpected fixture URL; live transport prohibited")
        }
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
            .code(200).message("Original fixture").body(body).build()
    }

    private fun context() = DesktopLoaderContext(ParsersBundleImpl,
        OkHttpClient.Builder().addInterceptor(fixture).build())

    // Shared offline fixture for the actual native IPC integration test.
    internal fun offlineSession(): RedoSourceSession =
        RedoSourceSession.open(context(), "MANGADEX", setOf("MANGADEX"))

    @Test
    fun pinnedHtmlParserSavesAndRestoresGenericTitleAndCover(): Unit = runBlocking {
        val htmlHost = "mangapill.com"
        val imageHost = "original-images.example.org"
        val original = "/manga/123/original"
        val firstChapter = "/chapters/123-10001000/original-chapter-1"
        val htmlFixture = Interceptor { chain ->
            val request = chain.request()
            val url = request.url
            val body = when (url.host to url.encodedPath) {
                htmlHost to "/search" -> """<div>
                    <a class="relative block" href="$original"><img data-src="https://$imageHost/cover.png"></a>
                    <div class="mt-3 font-black leading-tight line-clamp-2">Original HTML title</div>
                    </div>""".toResponseBody("text/html".toMediaType())
                htmlHost to original -> """<p class="text-sm text--secondary">Original detail</p>
                    <div id="chapters"><a href="$firstChapter">Chapter 1</a></div>""".toResponseBody("text/html".toMediaType())
                htmlHost to firstChapter -> """<img class="js-page" data-src="https://$imageHost/page.png">"""
                    .toResponseBody("text/html".toMediaType())
                imageHost to "/cover.png", imageHost to "/page.png" -> png.toResponseBody("image/png".toMediaType())
                else -> throw IOException("Unexpected fixture request; no live access")
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                .code(200).message("Original fixture").body(body).build()
        }
        fun session() = RedoSourceSession.open(DesktopLoaderContext(ParsersBundleImpl,
            OkHttpClient.Builder().addInterceptor(RedoPublicTransport.requestPolicy()).addInterceptor(htmlFixture).build()), "MANGAPILL")
        val first = session()
        val title = first.first(CatalogueMode.POPULAR).items.single()
        assertTrue(title.id.startsWith("MANGAPILL:"))
        assertEquals(title, first.first(CatalogueMode.SEARCH, "Original").items.single())
        assertArrayEquals(png, first.cover(title.id, null).bytes)
        val saved = first.snapshot(title.id)
        assertEquals(original, saved.locator)
        assertEquals("https://$imageHost/cover.png", saved.coverLocator)
        val reopened = session()
        val chapter = reopened.restore(saved).chapters.single()
        assertEquals(1, reopened.openChapter(title.id, chapter.id).count)
        assertArrayEquals(png, reopened.page(chapter.id, 0).bytes)
        assertArrayEquals(png, reopened.cover(title.id, saved).bytes)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session().restore(saved.copy(id = "MANGADEX:1")) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session().restore(saved.copy(locator = "https://foreign.example.org/title")) }
        }
        Unit
    }

    // Original fixture for the updated desktop-compatible HTTP MangaGeko parser.
    // Every request terminates inside this interceptor; the production
    // policy still checks each request and no source can receive network calls.
    @Test
    fun updatedMangaGekoReadsAndRestoresOriginalFixture(): Unit = runBlocking {
        assertMangaGekoChapterFixture("1")
    }

    private suspend fun assertMangaGekoChapterFixture(chapterLabel: String): ChapterSummary {
        val domain = "www.mgeko.cc"
        val images = "original-images.example.org"
        val locator = "/manga/original-geko/"
        val chapterLocator = "/chapter/original-geko-1/"
        val html = "text/html".toMediaType()
        val fixture = Interceptor { chain ->
            val request = chain.request()
            val u = request.url
            require(request.method == "GET" && u.isHttps)
            val body = when (u.host to u.encodedPath) {
                domain to "/browse-comics/data/" -> json(JSONObject()
                    .put("num_pages", 1)
                    .put("results_html", """<article class="comic-card"><div class="comic-card__title"><a href="$locator">Original Geko</a></div><div class="comic-card__cover"><img src="https://$images/cover.png"></div></article>"""))
                domain to "/search/" -> """<div class="novel-item"><a href="$locator"></a><div class="novel-title">Original Geko</div><div class="novel-cover"><img src="https://$images/cover.png"></div></div>""".toResponseBody(html)
                domain to locator -> """<div class="novel-header"><h1 class="novel-title">Original Geko</h1><div class="description">Original authored summary</div></div>""".toResponseBody(html)
                domain to "/manga/original-geko/all-chapters/" -> """<ul class="chapter-list"><li><a href="$chapterLocator"><span class="chapter-title">$chapterLabel</span></a></li></ul>""".toResponseBody(html)
                domain to chapterLocator -> """<div id="chapter-reader"><img src="https://$images/first.png"><img src="https://$images/second.png"></div>""".toResponseBody(html)
                images to "/cover.png", images to "/first.png", images to "/second.png" -> png.toResponseBody("image/png".toMediaType())
                else -> throw IOException("Unexpected authored Geko request; no live access")
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                .code(200).message("Original fixture").body(body).build()
        }
        fun session() = RedoSourceSession.open(DesktopLoaderContext(ParsersBundleImpl,
            OkHttpClient.Builder().dns { throw IOException("Network disabled") }
                .addInterceptor(RedoPublicTransport.requestPolicy()).addInterceptor(fixture).build()), "MANGAGEKO")
        val first = session()
        val title = first.first(CatalogueMode.POPULAR).items.single()
        assertTrue(title.id.startsWith("MANGAGEKO:"))
        assertEquals(title.id, first.first(CatalogueMode.SEARCH, "Original").items.single().id)
        assertArrayEquals(png, first.cover(title.id, null).bytes)
        val saved = first.snapshot(title.id)
        assertEquals(locator, saved.locator)
        val reopened = session()
        val chapter = reopened.restore(saved).chapters.single()
        assertEquals(2, reopened.openChapter(title.id, chapter.id).count)
        assertArrayEquals(png, reopened.page(chapter.id, 0).bytes)
        assertArrayEquals(png, reopened.page(chapter.id, 1).bytes)
        assertArrayEquals(png, reopened.cover(title.id, saved).bytes)
        for (page in 0..1) {
            val decoded = javax.imageio.ImageIO.read(reopened.page(chapter.id, page).bytes.inputStream())
            assertEquals(16, decoded.width)
            assertEquals(24, decoded.height)
        }
        return chapter
    }

    @Test
    fun mangaGekoOversizedOptionalChapterTitleDoesNotDiscardChapters(): Unit = runBlocking {
        val normal = assertMangaGekoChapterFixture("1 Original label")
        val long = assertMangaGekoChapterFixture("1 Original label " + "x".repeat(600))
        assertEquals(normal.copy(title = null), long)
        assertTrue(normal.title.orEmpty().contains("Original label"))
    }

    @Test
    fun malformedUnnumberedChapterTitleRemainsRejected(): Unit = runBlocking {
        chapterNumber = "0"
        val session = offlineSession()
        val title = session.first(CatalogueMode.POPULAR).items.first()
        val normal = session.details(title.id).chapters.single()
        assertNull(normal.number, "Unnumbered chapter fixture must exercise the grouping fallback")
        assertEquals("Original chapter", normal.title)
        chapterTitle += "x".repeat(600)
        val failure = assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.details(title.id) }
        }
        assertEquals("Invalid Reader metadata", failure.message)
        Unit
    }

    // Actual pinned Weeb Central parser, with entirely original offline HTML.
    // Missing credits or an aggregated author string are display-only defects,
    // not grounds to discard a valid source-local catalogue or chapter.
    private enum class ImageFault { HTTP_403, HTTP_503, MIME, INVALID, CHALLENGE }
    private fun weebFixture(author: String, fetchedPages: MutableList<String> = mutableListOf(),
                            imageFault: ImageFault? = null, catalogueStatus: Int? = null,
                            chapterLabel: String = "Chapter 1",
                            middleImage: ByteArray = png, middleMime: String = "image/png",
                            chapterHtml: String? = null): RedoSourceSession {
        val domain = "weebcentral.com"
        val images = "original-images.example.org"
        val html = "text/html".toMediaType()
        val fixture = Interceptor { chain ->
            val request = chain.request()
            val u = request.url
            require(request.method == "GET" && u.isHttps)
            if (u.host == images && u.encodedPath.endsWith(".png")) fetchedPages.add(u.encodedPath)
            if ((u.host == images && u.encodedPath == "/first.png" && imageFault != null) ||
                (u.host == domain && u.encodedPath == "/search/data" && catalogueStatus != null)) {
                val code = catalogueStatus ?: when (imageFault) {
                    ImageFault.HTTP_403, ImageFault.CHALLENGE -> 403
                    ImageFault.HTTP_503 -> 503
                    else -> 200
                }
                val mime = if (imageFault == ImageFault.INVALID) "image/png" else "text/html"
                return@Interceptor Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                    .code(code).message("private-response-message-canary")
                    .header("X-Private-Header", "private-header-canary")
                    .apply { if (imageFault == ImageFault.CHALLENGE) header("cf-mitigated", "challenge") }
                    .body("private-image-body-canary".toResponseBody(mime.toMediaType())).build()
            }
            val body = when (u.host to u.encodedPath) {
                domain to "/search/data" -> """
                    <article><section><a href="/series/original-weeb/original"><picture><img src="https://$images/cover.png"></picture></a></section>
                    <div class="text-ellipsis truncate text-white text-center text-lg z-20 w-[90%]">Original Weeb title</div></article>
                    <div>author: <a>$author</a></div>
                    """.toResponseBody(html)
                domain to "/series/original-weeb" -> """
                    <section x-data><section><img src="https://$images/cover.png"><ul></ul></section><section><h1>Original Weeb title</h1></section></section>
                    <div x-data><a href="/chapters/original-chapter"><span class="flex"><span>$chapterLabel</span></span></a></div>
                    """.toResponseBody(html)
                domain to "/chapters/original-chapter/images" -> (chapterHtml ?: """
                    <section x-data="scroll"><img src="https://$images/first.png"><img src="https://$images/middle.png"><img src="https://$images/last.png"></section>
                    """).toResponseBody(html)
                images to "/middle.png" -> middleImage.toResponseBody(middleMime.toMediaType())
                images to "/cover.png", images to "/first.png", images to "/last.png" -> png.toResponseBody("image/png".toMediaType())
                else -> throw IOException("Unexpected original Weeb fixture request; no live access")
            }
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                .code(200).message("Original fixture").body(body).build()
        }
        return RedoSourceSession.open(DesktopLoaderContext(ParsersBundleImpl,
            OkHttpClient.Builder().dns { throw IOException("Network disabled") }
                .addInterceptor(RedoPublicTransport.requestPolicy()).addInterceptor(fixture).build()), "WEEBCENTRAL")
    }

    @Test
    fun weebCatalogueIgnoresOversizedDisplayCredit(): Unit = runBlocking {
        val title = weebFixture("Original credit ".repeat(40)).first(CatalogueMode.POPULAR).items.single()
        assertEquals("Original Weeb title", title.title)
        assertTrue(title.id.startsWith("WEEBCENTRAL:"))
        assertTrue(title.authors.isEmpty())
    }

    @Test
    fun weebAuthorlessDetailsReadFirstAndMiddleAndRestore(): Unit = runBlocking {
        val fetched = mutableListOf<String>()
        val initial = weebFixture("Original creator", fetched)
        val title = initial.first(CatalogueMode.POPULAR).items.single()
        assertEquals(listOf("Original creator"), title.authors)
        val details = initial.details(title.id)
        assertEquals(title.id, details.title.id)
        assertTrue(details.title.authors.isEmpty())
        val saved = initial.snapshot(title.id)
        assertEquals("original-weeb", saved.locator)
        val chapter = details.chapters.single()
        assertEquals(3, initial.openChapter(title.id, chapter.id).count)
        // Decode the actual original image bytes, not just page URL counts.
        for (page in listOf(0, 1)) {
            val image = initial.page(chapter.id, page)
            assertEquals("image/png", image.mime)
            assertArrayEquals(png, image.bytes)
            val decoded = javax.imageio.ImageIO.read(image.bytes.inputStream())
            assertEquals(16, decoded.width)
            assertEquals(24, decoded.height)
        }
        initial.closeChapter(chapter.id)
        val reopened = weebFixture("Original creator", fetched)
        val reopenedChapter = reopened.restore(saved).chapters.single()
        assertEquals(chapter.id, reopenedChapter.id)
        assertEquals(3, reopened.openChapter(title.id, reopenedChapter.id).count)
        val image = reopened.page(reopenedChapter.id, 1)
        assertArrayEquals(png, image.bytes)
        assertEquals(24, javax.imageio.ImageIO.read(image.bytes.inputStream()).height)
        assertEquals(listOf("/first.png", "/middle.png", "/middle.png"), fetched)
        Unit
    }

    @Test
    fun weebOversizedOptionalChapterTitleDoesNotDiscardChapters(): Unit = runBlocking {
        suspend fun read(label: String): ChapterSummary {
            val first = weebFixture("Original creator", chapterLabel = label)
            val title = first.first(CatalogueMode.POPULAR).items.single()
            val chapter = first.details(title.id).chapters.single()
            val saved = first.snapshot(title.id)
            val reopened = weebFixture("Original creator", chapterLabel = label)
            assertEquals(chapter, reopened.restore(saved).chapters.single())
            assertEquals(3, reopened.openChapter(title.id, chapter.id).count)
            for (page in 0..1) {
                val decoded = javax.imageio.ImageIO.read(reopened.page(chapter.id, page).bytes.inputStream())
                assertEquals(16, decoded.width)
                assertEquals(24, decoded.height)
            }
            return chapter
        }
        val normal = read("Chapter 1 Original label")
        val long = read("Chapter 1 Original label " + "x".repeat(600))
        assertEquals(normal.copy(title = null), long)
        assertTrue(normal.title.orEmpty().contains("Original label"))
    }

    @Test
    fun stillAvifUsesGenericParserPageAndRestoresWithoutAcceptingOtherFormats(): Unit = runBlocking {
        val avif = Base64.getDecoder().decode("AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAKQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABgAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAMW1kYXQSAAoJGA0+7RAQ0GhAMhoUx4eGZQIIIJ5QAAAAVYGS+JZsUuU7lHuysA==")
        suspend fun opened(bytes: ByteArray, mime: String, valid: Boolean = false): Pair<RedoSourceSession, ChapterSummary> {
            val initial = weebFixture("Original creator", middleImage = bytes, middleMime = mime)
            val title = initial.first(CatalogueMode.POPULAR).items.single()
            val chapter = initial.details(title.id).chapters.single()
            val saved = initial.snapshot(title.id)
            assertEquals(3, initial.openChapter(title.id, chapter.id).count)
            assertArrayEquals(png, initial.page(chapter.id, 0).bytes)
            if (valid) {
                val middle = initial.page(chapter.id, 1)
                assertEquals(mime, middle.mime)
                assertArrayEquals(bytes, middle.bytes)
            }
            initial.closeChapter(chapter.id)
            val restored = weebFixture("Original creator", middleImage = bytes, middleMime = mime)
            assertEquals(chapter, restored.restore(saved).chapters.single())
            assertEquals(3, restored.openChapter(title.id, chapter.id).count)
            return restored to chapter
        }
        fun changed(bytes: ByteArray, offset: Int, brand: String): ByteArray =
            bytes.copyOf().also { brand.toByteArray(Charsets.US_ASCII).copyInto(it, offset) }
        val compatible = changed(avif, 8, "mif1")
        for (bytes in listOf(avif, compatible)) {
            val (session, chapter) = opened(bytes, "image/avif", valid = true)
            val image = session.page(chapter.id, 1)
            assertEquals("image/avif", image.mime)
            assertArrayEquals(bytes, image.bytes)
        }
        val malformed = listOf(changed(avif, 8, "avis"), changed(avif, 8, "isom"),
            changed(avif, 8, "heic"), changed(compatible, 16, "heic"), avif.copyOf(32),
            avif.copyOf(15)) + listOf(0, 1, 15, 17, 4097, -1).map { size ->
            avif.copyOf().also { java.nio.ByteBuffer.wrap(it).putInt(size) }
        }
        for (bytes in malformed) {
            val (session, chapter) = opened(bytes, "image/avif")
            val error = wireError(session, JSONObject().put("kind", "page").put("chapterId", chapter.id).put("index", 1))
            assertEquals("invalid-image", error.getString("error"))
        }
        val (session, chapter) = opened(avif, "application/octet-stream")
        val error = wireError(session, JSONObject().put("kind", "page").put("chapterId", chapter.id).put("index", 1))
        assertEquals("unsupported-image-mime", error.getString("error"))
    }

    private fun wireError(session: RedoSourceSession, request: JSONObject): JSONObject {
        val raw = request.put("version", 1).put("seq", 1).toString().toByteArray(Charsets.UTF_8)
        val input = java.io.ByteArrayOutputStream().also {
            java.io.DataOutputStream(it).apply { writeInt(raw.size); write(raw); flush() }
        }
        val response = java.io.ByteArrayOutputStream()
        RedoSessionProtocol(session).serve(input.toByteArray().inputStream(), response)
        val output = java.io.DataInputStream(response.toByteArray().inputStream())
        val json = JSONObject(String(output.readNBytes(output.readInt()), Charsets.UTF_8))
        assertEquals(-1, output.read(), "No response body, image or private metadata may be emitted")
        assertTrue(json.isNull("data"))
        assertEquals(0, json.getInt("bodyBytes"))
        assertFalse(json.toString().contains("private-"))
        assertFalse(json.toString().contains("original-weeb"))
        assertFalse(json.toString().contains("weebcentral.com"))
        return json
    }

    @Test
    fun pageManifestAndLocatorDiagnosticsAreDistinct(): Unit = runBlocking {
        for ((html, reason) in listOf(
            """<section x-data="changed"><img src="https://original-images.example.org/first.png"></section>""" to "empty-page-manifest",
            """<section x-data="scroll"><img src="https://original-images.example.org/first.png"><img src="https://original-images.example.org/first.png"></section>""" to "invalid-page-manifest",
        )) {
            val fetched = mutableListOf<String>()
            val session = weebFixture("Original creator", fetched, chapterHtml = html)
            val title = session.first(CatalogueMode.POPULAR).items.single()
            val chapter = session.details(title.id).chapters.single()
            val result = wireError(session, JSONObject().put("kind", "chapter").put("mangaId", title.id).put("id", chapter.id))
            assertEquals(reason, result.getString("error"))
            assertTrue(fetched.isEmpty())
        }
        val invalid = weebFixture("Original creator", chapterHtml =
            """<section x-data="scroll"><img src="http://original-images.example.org/first.png"></section>""")
        val title = invalid.first(CatalogueMode.POPULAR).items.single()
        val chapter = invalid.details(title.id).chapters.single()
        assertEquals(1, invalid.openChapter(title.id, chapter.id).count)
        val result = wireError(invalid, JSONObject().put("kind", "page").put("chapterId", chapter.id).put("index", 0))
        assertEquals("unsupported-page-locator", result.getString("error"))
        Unit
    }

    @Test
    fun imageAndHttpDiagnosticsExposeOnlyClosedReasons(): Unit = runBlocking {
        val cases = listOf(
            Triple(ImageFault.HTTP_403, "http-status", 403),
            Triple(ImageFault.HTTP_503, "http-status", 503),
            Triple(ImageFault.MIME, "unsupported-image-mime", null),
            Triple(ImageFault.INVALID, "invalid-image", null),
            Triple(ImageFault.CHALLENGE, "browser-verification", null),
        )
        for ((fault, reason, status) in cases) {
            val session = weebFixture("Original creator", imageFault = fault)
            val title = session.first(CatalogueMode.POPULAR).items.single()
            val chapter = session.details(title.id).chapters.single()
            assertEquals(3, session.openChapter(title.id, chapter.id).count)
            val response = wireError(session, JSONObject().put("kind", "page").put("chapterId", chapter.id).put("index", 0))
            assertEquals(reason, response.getString("error"))
            assertEquals(status, if (response.has("httpStatus")) response.getInt("httpStatus") else null)
            assertEquals(setOf("version", "seq", "data", "error", "bodyBytes") +
                if (status != null) setOf("httpStatus") else emptySet(), response.keySet())
            // Failure must not break reading another admitted page.
            assertArrayEquals(png, session.page(chapter.id, 1).bytes)
        }
        // Upstream's typed HTTP failure during catalogue parsing: no raw error text/URL.
        val catalogue = wireError(weebFixture("Original creator", catalogueStatus = 503),
            JSONObject().put("kind", "first").put("mode", "popular").put("query", JSONObject.NULL))
        assertEquals("http-status", catalogue.getString("error"))
        assertEquals(503, catalogue.getInt("httpStatus"))
        Unit
    }

    @Test
    fun actualPinnedParserCatalogueDetailsChapterAndPage(): Unit = runBlocking {
        val session = RedoSourceSession.open(context(), "MANGADEX", setOf("MANGADEX"))
        val first = session.first(CatalogueMode.POPULAR)
        assertEquals(listOf("Original A", "Original B"), first.items.map { it.title })
        assertEquals(2, first.nextOffset)
        val second = session.next()
        assertEquals(listOf("Original C"), second.items.map { it.title })
        assertEquals(4, second.nextOffset, "raw count, not deduplicated count")
        assertNull(session.next().nextOffset)
        val search = session.first(CatalogueMode.SEARCH, "Original")
        assertEquals(first.items, search.items)
        assertTrue(requests.any { it.startsWith("/manga?") && it.contains("title=Original") })
        val latest = session.first(CatalogueMode.LATEST)
        assertEquals(first.items, latest.items)
        val selected = first.items.first().id
        assertTrue(selected.startsWith("MANGADEX:"))
        val detail = session.details(selected)
        assertEquals("Original fixture description.", detail.description)
        assertEquals("Original chapter", detail.chapters.single().title)
        val chapter = detail.chapters.single()
        assertTrue(chapter.id.startsWith("$selected:"))
        val pages = session.openChapter(selected, chapter.id)
        assertEquals(1, pages.count)
        val image = session.page(chapter.id, 0)
        assertEquals("image/png", image.mime)
        assertArrayEquals(png, image.bytes)
        // Starting another catalogue must not change the active chapter.
        session.first(CatalogueMode.SEARCH, "Original")
        assertArrayEquals(png, session.page(chapter.id, 0).bytes)
        session.closeChapter(chapter.id)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.page(chapter.id, 0) }
        }
        Unit
    }

    @Test
    fun invalidOwnershipFailedRefreshAndCorruptPageRecover(): Unit = runBlocking {
        assertThrows(IllegalArgumentException::class.java) {
            RedoSourceSession.open(context(), "MANGADEX", emptySet())
        }
        val session = RedoSourceSession.open(context(), "MANGADEX", setOf("MANGADEX"))
        val selected = session.first(CatalogueMode.POPULAR).items.first().id
        val detail = session.details(selected)
        val chapter = detail.chapters.single().id
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.details("OTHER_SOURCE:1") }
        }
        failDetails = true
        assertThrows(IOException::class.java) {
            runBlocking { session.details(selected) }
        }
        // Previously accepted detail remains usable after the failed refresh.
        failDetails = false
        assertEquals(1, session.openChapter(selected, chapter).count)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.openChapter("OTHER_SOURCE:1", chapter) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.page(chapter, 1) }
        }
        badPage = true
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.page(chapter, 0) }
        }
        badPage = false
        assertArrayEquals(png, session.page(chapter, 0).bytes)
    }

    @Test
    fun savedIdentityRestoresWithoutPriorCatalogue(): Unit = runBlocking {
        val firstSession = offlineSession()
        val title = firstSession.first(CatalogueMode.POPULAR).items.first()
        val saved = firstSession.snapshot(title.id)
        assertEquals(mangaA, saved.locator)
        val resumed = offlineSession()
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { resumed.details(title.id) }
        }
        val detail = resumed.restore(saved)
        assertEquals(title.id, detail.title.id)
        val chapter = detail.chapters.single()
        assertEquals(1, resumed.openChapter(title.id, chapter.id).count)
        assertArrayEquals(png, resumed.page(chapter.id, 0).bytes)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { resumed.restore(saved.copy(locator = "https://fixture.invalid/private")) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { resumed.restore(saved.copy(id = "MANGADEX:1")) }
        }
        assertArrayEquals(png, resumed.page(chapter.id, 0).bytes)
    }

    @Test
    fun coversUseOwnedTitleAndDoNotResetActiveChapter(): Unit = runBlocking {
        val session = offlineSession()
        val rows = session.first(CatalogueMode.POPULAR).items
        val title = rows.first()
        val saved = session.snapshot(title.id)
        assertArrayEquals(png, session.cover(title.id, null).bytes)
        val detail = session.details(title.id)
        val chapter = detail.chapters.single()
        session.openChapter(title.id, chapter.id)
        assertArrayEquals(png, session.cover(rows.last().id, null).bytes)
        assertArrayEquals(png, session.page(chapter.id, 0).bytes)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { session.cover("MANGADEX:0", saved) }
        }
        val fresh = offlineSession()
        assertArrayEquals(png, fresh.cover(title.id, saved).bytes)
        // Restoring just a cover cannot publish chapter details or open a page.
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { fresh.openChapter(title.id, chapter.id) }
        }
    }

    @Test
    fun productionTransportRejectsUnreviewedDestinations() {
        val id = "10000000-0000-4000-8000-000000000001"
        val image = "https://fixture.mangadex.network/token/data/0123456789abcdef0123456789abcdef/page.png"
        val cover = "https://uploads.mangadex.org/covers/$id/original-cover.jpg.256.jpg"
        assertTrue(MangaDexTransport.allowedCover(cover.toHttpUrl()))
        assertTrue(MangaDexTransport.allowed(cover.toHttpUrl()))
        assertFalse(MangaDexTransport.allowed(cover.replace("/covers/", "/other/").toHttpUrl()))
        assertFalse(MangaDexTransport.allowed((cover + "?unexpected=1").toHttpUrl()))
        for (url in listOf("https://api.mangadex.org/manga", "https://api.mangadex.org/manga/$id/feed",
            "https://api.mangadex.org/at-home/server/$id?forcePort443=false", image)) {
            assertTrue(MangaDexTransport.allowed(url.toHttpUrl()), url)
        }
        for (url in listOf("http://api.mangadex.org/manga", "https://api.mangadex.org:444/manga",
            "https://user@api.mangadex.org/manga", "https://api.mangadex.org/account",
            "https://api.mangadex.org.example.invalid/manga", "https://127.0.0.1/manga",
            image.replace("fixture.mangadex.network", "fixture.invalid"),
            image.replace("/data/", "/admin/"), image + "?unexpected=1")) {
            assertFalse(MangaDexTransport.allowed(url.toHttpUrl()), url)
        }
        for (ip in listOf("127.0.0.1", "10.1.2.3", "100.64.0.1", "169.254.169.254",
            "172.16.0.1", "192.168.1.1", "198.18.0.1", "203.0.113.1", "224.0.0.1", "::1")) {
            // Numeric literals only; this test never resolves a public hostname.
            assertFalse(MangaDexTransport.publicAddress(InetAddress.getByName(ip)), ip)
        }
        assertTrue(MangaDexTransport.publicAddress(InetAddress.getByAddress(byteArrayOf(8, 8, 8, 8))))
    }

    @Test
    fun unsupportedDesktopServicesRemainUnavailable() {
        val host = context()
        assertThrows(UnsupportedOperationException::class.java) {
            runBlocking { host.evaluateJs("https://fixture.invalid", "original fixture", 1000) }
        }
        assertThrows(UnsupportedOperationException::class.java) { host.createBitmap(1, 1) }
        assertTrue(requests.isEmpty())
    }
}
