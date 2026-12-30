package suwayomi.tachidesk.server.settings.generation

import com.typesafe.config.ConfigFactory
import suwayomi.tachidesk.server.ServerConfig
import suwayomi.tachidesk.server.settings.SettingsRegistry
import suwayomi.tachidesk.server.util.ConfigTypeRegistration
import java.io.File
import kotlin.reflect.KProperty1
import kotlin.reflect.full.memberProperties

/**
 * Build-time helper only. Trigger upstream delegate registration exactly as
 * SettingsGenerator.triggerSettingRegistration at v2.4.2373, then invoke its
 * SettingsConfigFileGenerator alone. The stub config is never shipped; the
 * generated reference contains exact declared upstream default metadata.
 */
fun main(args: Array<String>) {
    check(args.size == 2)
    ConfigTypeRegistration.registerCustomTypes()
    val registrationStub = ConfigFactory.parseString(
        """
        server {
            ip = "0.0.0.0"
            port = 4567
        }
        """.trimIndent(),
    )
    val tempConfig = ServerConfig { registrationStub.getConfig("server") }
    // Upstream intentionally accesses every delegate during registration;
    // missing runtime inputs in this build-only stub must not supply defaults.
    tempConfig::class.memberProperties.forEach { prop ->
        try {
            @Suppress("UNCHECKED_CAST")
            (prop as KProperty1<ServerConfig, Any?>).get(tempConfig)
        } catch (_: Exception) {
            // Same metadata-registration behavior as exact upstream generator.
        }
    }
    val settings = SettingsRegistry.getAll()
    val expected = settings.values.filter { it.deprecated == null }
    check(expected.isNotEmpty())
    val mainDir = File(args[0])
    SettingsConfigFileGenerator.generate(mainDir, File(args[1]), settings)
    val file = mainDir.resolve("server-reference.conf")
    check(file.isFile && file.length() > 0)
    val generated = ConfigFactory.parseFile(file)
    check(expected.all { generated.hasPathOrNull("server." + it.name) })
    println("TSUGI_CONFIG_DEFAULTS_FROM_UPSTREAM_METADATA count=" + expected.size + " bytes=" + file.length())
}
