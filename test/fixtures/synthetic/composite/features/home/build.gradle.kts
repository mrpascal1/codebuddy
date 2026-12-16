plugins {
    alias(libs.plugins.acme.android)
}

dependencies {
    implementation(project(":missing"))
    implementation(libs.not.declared)
}
