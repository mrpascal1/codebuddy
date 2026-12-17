plugins {
    id("com.android.library")
    id("com.google.dagger.hilt.android")
}
android { namespace = "com.ex.network" }
dependencies {
    implementation("com.google.dagger:hilt-android:2.52")
    api("com.squareup.okhttp3:okhttp:4.12.0")
}
