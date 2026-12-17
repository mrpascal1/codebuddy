plugins {
    id("com.android.application")
}

android { namespace = "com.ex.app" }

dependencies {
    implementation(project(":core"))
}
