plugins {
    id("com.android.application")
    id("com.google.dagger.hilt.android")
}
android { namespace = "com.ex.app" }
dependencies {
    implementation(project(":feature:home"))
    implementation(project(":core:data"))
    implementation("com.google.dagger:hilt-android:2.52")
    testImplementation("com.google.dagger:hilt-android-testing:2.52")
}
