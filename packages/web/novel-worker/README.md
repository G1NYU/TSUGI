# LNReader worker

This bundled QuickJS WebAssembly worker does not have direct file, profile,
cookie, DOM or network capabilities. Its guest uses a narrow source-specific
message channel. The native app approves the exact installed bundle's digest
and origins, enforces bounded public HTTPS GET operations, and sends text or
recognized raster bytes back; no content is interpreted on the native side.
The worker parses chapter HTML into inert text and never mounts source markup.

Runtime contributions: QuickJS/quickjs-emscripten, Cheerio, htmlparser2,
and Day.js (MIT), and their transitive parsers. Bounded Base64 and date
helpers operate on text only, not source access. Ordinary GET results carry
a canonical same-origin URL and an actual status so a parser can distinguish
missing content; protected responses are not returned. See the generated notices in
the delivered worker asset directory. JS sources are separate, user-installed
extensions and not redistributed by TSUGI. No login, site-specific Javascript,
challenge handling, unrestricted cross-origin covers, or rich embedded chapter
media in this first desktop compatibility subset.
