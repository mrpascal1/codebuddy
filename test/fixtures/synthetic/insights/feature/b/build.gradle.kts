plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android { namespace = "com.ex.feature.b" }

dependencies {

    implementation(project(":core:x"))
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
}
