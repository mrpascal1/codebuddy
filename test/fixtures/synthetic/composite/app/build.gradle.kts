plugins {
    id("com.android.application")
    kotlin("android")
    alias(libs.plugins.acme.android)
}

android {
    namespace = "com.acme.app"
}

dependencies {
    implementation(project(":feature:home"))
    implementation("com.acme:shiny:1.0")
    implementation("org.legacy:old-name:0.9")
    implementation(libs.okhttp)
}
