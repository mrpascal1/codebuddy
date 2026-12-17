plugins {
    id("com.android.library")
    id("com.google.dagger.hilt.android")
}
android { namespace = "com.ex.data" }
dependencies {
    implementation(project(":core:network"))
    implementation("com.google.dagger:hilt-android:2.52")
}
