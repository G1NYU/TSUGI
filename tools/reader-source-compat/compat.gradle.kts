import org.gradle.api.artifacts.component.ModuleComponentIdentifier
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}
dependencies {
    implementation(project(":AndroidCompat"))
    implementation(project(":AndroidCompat:Config"))
    implementation(project(":server:server-config"))
    implementation(libs.bundles.shared)
    implementation(libs.bundles.okhttp)
    implementation(libs.okio)
    implementation(libs.injekt)
    implementation(libs.android.stubs)
    implementation(libs.bundles.polyglot)
    implementation(libs.serialization.xml.core)
    implementation(libs.serialization.xml)
    implementation(libs.sort)
    implementation(libs.cache4k)
    implementation(libs.bouncycastle)
}
tasks.register("runtimeInventory") {
    dependsOn(tasks.jar,":AndroidCompat:jar",":AndroidCompat:Config:jar",":server:server-config:jar")
    doLast {
        val out = layout.buildDirectory.dir("runtime-inventory").get().asFile
        out.mkdirs()
        val runtime = configurations.runtimeClasspath.get().incoming.artifacts.artifacts
        val rows = runtime.map { artifact ->
            val id = artifact.id.componentIdentifier
            val coord = if (id is ModuleComponentIdentifier) listOf(id.group,id.module,id.version).joinToString(":") else id.displayName
            coord + "\t" + artifact.file.absolutePath
        }.sorted()
        out.resolve("artifacts.tsv").writeText(rows.joinToString("\n") + "\n")
        out.resolve("compat-jar.txt").writeText(tasks.jar.get().archiveFile.get().asFile.absolutePath)
    }
}

tasks.processResources {
    dependsOn(":config-resource-generator:generateServerReference")
    from(project(":config-resource-generator").layout.buildDirectory.dir("generated/main")) {
        include("server-reference.conf")
    }
}
