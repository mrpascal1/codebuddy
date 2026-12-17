plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android { namespace = "com.ex.core.y" }

dependencies {
    implementation(project(":core:x"))
}
