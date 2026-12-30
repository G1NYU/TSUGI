/*
 * Adapted from Square zstd-kmp v0.4.0 JvmZstd.kt (Apache License 2.0),
 * Copyright (C) 2025 Square, Inc. Lab-only Windows immutable resource loader.
 */
package com.squareup.zstd;
import java.io.InputStream;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.HexFormat;

final class Zstd__JvmZstdKt {
  private Zstd__JvmZstdKt() {}
  // Same public static final ()V binary method descriptor as upstream.
  public static final void loadNativeLibrary() {
    try {
      // Only a protected host-owned CodeSource, not cwd/env/property/caller input.
      Path classes=Path.of(Zstd__JvmZstdKt.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath().normalize();
      Path root=classes.getParent();
      if (!"classes".equals(classes.getFileName().toString()) ||
          !root.getFileName().toString().matches("TsugiContainment-[0-9]+-[0-9]+") ||
          !"amd64".equals(System.getProperty("os.arch")) ||
          !System.getProperty("os.name").startsWith("Windows")) {
        throw new SecurityException("fixed native path/platform mismatch");
      }
      Path lib=root.resolve("native").resolve("zstd-kmp.dll");
      if (!Files.isRegularFile(lib, LinkOption.NOFOLLOW_LINKS) ||
          !lib.isAbsolute() || !lib.normalize().equals(lib) || Files.isSymbolicLink(lib) ||
          Files.isWritable(lib) || Files.isWritable(lib.getParent()) ||
          Files.isWritable(classes)) {
        throw new SecurityException("fixed native path not immutable");
      }
      // Do not traverse ancestors with the restricted Java token (access intentionally denied).
      // Native parent verifies actual canonical path/non-reparse on held file and directory handles.
      // Native parent holds exact no-write/no-delete file pins and directory ancestry
      // pins across this call. No writable temp extraction or path fallback.
      final byte[] expected=HexFormat.of().parseHex("9087601589884feb784c3cb78ba69cbda3c74907b6a6f20aaaf8082e34fa1401");
      try(InputStream input=Files.newInputStream(lib,LinkOption.NOFOLLOW_LINKS)) {
        byte[] bytes=input.readNBytes(609793);
        if(bytes.length!=609792 || !MessageDigest.isEqual(expected,MessageDigest.getInstance("SHA-256").digest(bytes))) {
          throw new SecurityException("fixed native identity mismatch");
        }
      }
      System.load(lib.toString());
    } catch (java.io.IOException|java.net.URISyntaxException|java.security.NoSuchAlgorithmException e) {
      throw new SecurityException("fixed native verification failed",e);
    }
  }
}
