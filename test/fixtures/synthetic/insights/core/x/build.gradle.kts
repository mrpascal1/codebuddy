plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android { namespace = "com.ex.core.x" }

dependencies {
    implementation(project(":core:y"))
    testImplementation(project(":core:testing"))
}
