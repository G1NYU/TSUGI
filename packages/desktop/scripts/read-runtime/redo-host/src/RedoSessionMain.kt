package org.tsugi.reader.redo.host

import org.koitharu.kotatsu.parsers.DirectParsersAccess
import org.koitharu.kotatsu.parsers.core.ParsersBundleImpl

/** Loaded only by the native-owned Java gate after process containment. */
@OptIn(DirectParsersAccess::class)
internal object RedoSessionMain {
    @JvmStatic
    fun run(source: String) {
        require(source == "MANGADEX") { "Source not reviewed for this host" }
        val protocolOutput = System.out
        // Unexpected library logging must not corrupt the framed stdout pipe.
        System.setOut(System.err)
        val context = DesktopLoaderContext(ParsersBundleImpl, MangaDexTransport.client())
        val session = RedoSourceSession.open(context, source, setOf("MANGADEX"))
        RedoSessionProtocol(session).serve(System.`in`, protocolOutput)
    }
}
