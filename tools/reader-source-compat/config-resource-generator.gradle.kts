plugins {
    alias(libs.plugins.kotlin.jvm)
}
dependencies {
    implementation(project(":server:server-config"))
    implementation(project(":AndroidCompat"))
    implementation(project(":AndroidCompat:Config"))
    implementation(kotlin("reflect"))
    implementation(libs.config)
    implementation(libs.config4k)
    implementation(libs.slf4japi)
    implementation(libs.kotlinlogging)
}
tasks.register<JavaExec>("generateServerReference") {
    dependsOn(tasks.classes)
    val out = layout.buildDirectory.dir("generated/main")
    val test = layout.buildDirectory.dir("generated/test")
    inputs.files(sourceSets.main.get().allSource)
    inputs.files(configurations.runtimeClasspath)
    outputs.file(out.map { it.file("server-reference.conf") })
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("suwayomi.tachidesk.server.settings.generation.GenerateCompatConfigKt")
    args(out.get().asFile.absolutePath, test.get().asFile.absolutePath)
}
