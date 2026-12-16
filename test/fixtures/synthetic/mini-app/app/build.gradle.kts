plugins {
    alias(libs.plugins.android.application)
}

android {
    namespace = "com.example.app"
}

dependencies {
    implementation(projects.core.data)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
}
