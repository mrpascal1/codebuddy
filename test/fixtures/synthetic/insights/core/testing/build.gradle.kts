plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android { namespace = "com.ex.core.testing" }

dependencies {
    implementation(project(":core:x"))
}
