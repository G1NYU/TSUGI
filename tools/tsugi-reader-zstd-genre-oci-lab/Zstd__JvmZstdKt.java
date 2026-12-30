/*
 * Adapted from Square zstd-kmp v0.4.0 JvmZstd.kt (Apache License 2.0),
 * Copyright (C) 2025 Square, Inc. See ZSTD-APACHE-2.0.txt.
 * Lab modification: fixed immutable Linux amd64 resource, not writable temp.
 */
package com.squareup.zstd;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;

final class Zstd__JvmZstdKt {
  private Zstd__JvmZstdKt() {}
  // Same public static final ()V binary method descriptor as upstream.
  public static final void loadNativeLibrary() {
    final Path lib = Path.of("/opt/fixture/native/libzstd-kmp.so");
    final int size = 687320;
    final String expected = "81dcfd240cbb7a6952b69138e8605bea486c73a478d218fb787540742f6b2b7c";
    try {
      if (!"Linux".equals(System.getProperty("os.name")) ||
          !"amd64".equals(System.getProperty("os.arch")) ||
          !Files.isRegularFile(lib, LinkOption.NOFOLLOW_LINKS) ||
          !lib.toRealPath().equals(lib)) {
        throw new SecurityException("fixed native path/platform mismatch");
      }
      for (Path p = lib; p != null; p = p.getParent()) {
        if (Files.isSymbolicLink(p) || Files.isWritable(p)) {
          throw new SecurityException("fixed native path not immutable");
        }
      }
      try (InputStream input = Files.newInputStream(lib, LinkOption.NOFOLLOW_LINKS)) {
        byte[] bytes = input.readNBytes(size + 1);
        String actual = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        if (bytes.length != size || !MessageDigest.isEqual(HexFormat.of().parseHex(expected),HexFormat.of().parseHex(actual))) {
          throw new SecurityException("fixed native identity mismatch");
        }
      }
      // The exact regular file and all ancestor dirs are part of the OCI read-only root.
      // No env/property/path fallback. The caller class is the same application loader
      // that owns the original Zstd facade, compressor and decompressor native methods.
      System.load(lib.toString());
    } catch (java.io.IOException | java.security.NoSuchAlgorithmException e) {
      throw new SecurityException("fixed native verification failed", e);
    }
  }
}
