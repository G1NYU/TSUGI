import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinJvmCompile
plugins {
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ktlint) apply false
}
allprojects {
    group = "suwayomi"
    version = "1.0"
    repositories {
        mavenCentral()
        google()
        maven("https://github.com/Suwayomi/Suwayomi-Server/raw/android-jar-stable/")
        maven("https://jitpack.io")
        maven("https://jogamp.org/deployment/maven")
        maven("https://packages.jetbrains.team/maven/p/ij/intellij-dependencies")
    }
}
subprojects {
    dependencyLocking { lockAllConfigurations() }
    configurations.configureEach {
        exclude(group = "de.femtopedia.dex2jar")
        // Gradle forbids failOnDynamicVersions together with dependency locking.
        // Lock exactly resolved versions; report/reject unbounded selectors up front.
        resolutionStrategy.eachDependency {
            val v = requested.version.orEmpty()
            require(!v.endsWith("+") && !v.startsWith("latest.") && !v.endsWith("-SNAPSHOT")) {
                "Unbounded or changing dependency selector: " + requested
            }
        }
    }
    plugins.withType<JavaPlugin> {
        extensions.configure<JavaPluginExtension> {
            sourceCompatibility = JavaVersion.VERSION_21
            targetCompatibility = JavaVersion.VERSION_21
        }
    }
    tasks.withType<KotlinJvmCompile>().configureEach {
        compilerOptions {
            jvmTarget = JvmTarget.JVM_21
            freeCompilerArgs.add("-Xcontext-parameters")
        }
    }
    tasks.withType<AbstractArchiveTask>().configureEach {
        isPreserveFileTimestamps = false
        isReproducibleFileOrder = true
    }
}
