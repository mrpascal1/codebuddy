plugins {
    id("com.android.library")
    id("com.google.dagger.hilt.android")
}
android { namespace = "com.ex.home" }
dependencies {
    implementation(project(":core:data"))
    implementation("com.google.dagger:hilt-android:2.52")
}
