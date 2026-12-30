# Android API30 and JCEF source provenance and attribution

This evidence is tied to exact dependency bytes in the thin Reader runtime.
It establishes corresponding public source provenance and records applicable
notices; it is not legal advice, a complete product compliance sign-off, or
an authorization to use vendor trademarks.

## Modified Android API30 stub (no Android server or proprietary runtime)

The exact `com.github.Suwayomi:android-jar:1.0.0` binary
(SHA-256 `2743be4f4c9ba50f8c86ccc0769e5be5246542488b34e6085a2574ca8ac303e3`)
is a logical byte-for-byte subset of the public
[AOSP Android 11 API30 prebuilt](https://android.googlesource.com/platform/prebuilts/sdk/+/dbb25e22e559de4e265ea6c2a4284485a027931a/30/public/android.jar)
(SHA-256 `2f0e6e4ec44e95beefe0c041541afcec4f55f8b964b33599a987efb6e972f990`).
The exact same prebuilt bytes occur at both Android 11 r1 and r39 tags.
No undocumented additions or changed class/resource bytes were found:
10,704 retained entries equal the official AOSP source-repository prebuilt,
1,649 class entries only removed; none added/changed. The earlier Suwayomi
API30 transformation removed 1,559 classes, subsequent AndroidCompat shim
changes removed 90 more. Logical entry equality is independent of ZIP order,
compression and timestamp metadata.

Corresponding source/build recipe: the exact Android 11 r1 source manifest
`provenance/manifest-default.xml` identifies the public
[AOSP source tree](https://android.googlesource.com/platform/manifest/+/e0a1ee6450c817d46067ddc7574819044a2169e9/default.xml).
Relevant immutable repository revisions are listed in
`provenance/evidence.json`: frameworks/base, libcore, external/icu,
tools/metalava, build/soong and build. The exact removed class list
`provenance/android-removed-classes.txt` describes the source transformation;
the verification script independently compares all entries before accepting
the reconstruction. The original Suwayomi modification history is
[API30 import](https://github.com/Suwayomi/Suwayomi-Server/commit/d0c6bf24a8fccd0fbfa424306783006b0ec53ad2)
and [latest filtering commit](https://github.com/Suwayomi/Suwayomi-Server/commit/3983289d9481a8ba99c0b16350b27f41364906a2).

All retained class entries are Android, Dalvik or Metalava AndroidX stubs
(3,101 classes), not java/javax/org OpenJDK namespace classes. Original
libcore and ojluni notices remain intact nevertheless. Framework/base and
core/res declare Apache-2.0; their exact NOTICE files, libcore license/NOTICE,
ICU notices and exact original prebuilt SDK NOTICE are supplied, along with
the known Apache-2.0 text. The tagged SDK NOTICE explicitly exempts its
open-source licensed components from the SDK license agreement; this
evidence establishes the exact AOSP open-source origin of this stub subset,
not an assertion about unrelated SDK components. Preserve the mixed
component notices and applicable source offers, and do not claim that
Android names/logos grant trademark rights.

## JCEF Java ABI (no native Chromium/JCEF browser payload)

The exact `org.jetbrains.intellij.deps.jcef:jcef`
`144.0.15-g72717cf-chromium-144.0.7559.172-api-1.21-262-b37`
binary SHA-256 `1899c0290d492ecb45ff2e12b9fbf63e52b262e989d55da8eb40812bf8a06030`
has 3,411 classes and 375 top-level class names. The vendor's official
[same-version source archive](https://packages.jetbrains.team/maven/p/ij/intellij-dependencies/org/jetbrains/intellij/deps/jcef/jcef/144.0.15-g72717cf-chromium-144.0.7559.172-api-1.21-262-b37/jcef-144.0.15-g72717cf-chromium-144.0.7559.172-api-1.21-262-b37-sources.jar)
SHA-256 `d6bdb53acf704f3208eaf3c50cc6c8847b71631bc01642c3d14a03bd22005496`
contains 372 Java files, all byte-identical Git source blobs at
[JetBrains/jcef Java source commit](https://github.com/JetBrains/jcef/tree/becc5ec31adc7ab1101f74a2920246842c462713/java).
The remaining outer classes are the two package-private Thrift classes
defined in TZlibTransport.java and the module descriptor in the same commit.
Several adjacent commits have identical Java source; this is a source
equivalence statement, not an assertion of a unique native build commit.

Preserve the exact JCEF BSD-root license, Apache-2.0 source header obligations,
and Apache Thrift LICENSE/NOTICE. JetBrains relocated the ASF Thrift runtime
from org.apache.thrift to com.jetbrains.cef.remote.thrift and substitutes
logging. Exact [Thrift 0.19.0 source](https://github.com/apache/thrift/tree/5656208a202ca0be4d4dc44125b5ca0485f91bf0)
matches 125 vendored Java files after the mechanical package/logging
relocation; eight files have local edits and two local substitutes, enumerated
in provenance/evidence.json. Generated Java RPC code carries two 0.19.0
and 22 0.20.0 compiler headers; exact [Thrift 0.20.0 source](https://github.com/apache/thrift/tree/0d0ac75347267f7c12fc9b5b349bf9ef7f632347)
has identical LICENSE/NOTICE blobs. This document and the bundled evidence
explicitly record this vendor relocation, curated subset and local changes.
No arbitrary external browser or native CEF payload is redistributed by
this JAR.

## Distribution review

The previously missing concrete Android/JCEF source provenance and notices
are now documented and supplied in this research-only overlay. The original
signed runtime dependencies remain byte-identical. Final redistribution
still requires the exact source/notice offer, all applicable third-party
licenses and modified-source obligations, complete release compliance review,
and runtime manifest re-pinning. No publication is performed by this layer.
