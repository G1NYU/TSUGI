package xyz.nulldev.ts.config

/*
 * Copyright (C) Contributors to the Suwayomi project
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import java.nio.file.Files
import java.nio.file.Path

// TSUGI host-only compatibility modification: native owner must supply an
// isolated root. The upstream eager fallback queries ambient Windows shell
// directories even when this property is present. Never do so in this host.

const val CONFIG_PREFIX = "suwayomi.tachidesk.config"

val ApplicationRootDir: String
    get(): String {
        val root = System.getProperty("$CONFIG_PREFIX.server.rootDir") ?: error("Owned fixture root required")
        val dir = Path.of(root)
        check(dir.isAbsolute && Files.isDirectory(dir))
        return root
    }
