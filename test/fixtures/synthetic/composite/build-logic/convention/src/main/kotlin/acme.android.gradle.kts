plugins {
    id("com.android.library")
}

val libs = versionCatalogs.named("libs")

dependencies {
    "implementation"(libs.findBundle("network").get())
}

pluginManager.withPlugin("org.jetbrains.kotlin.android") {
    dependencies {
        "implementation"("org.jetbrains.kotlin:kotlin-stdlib")
    }
}
