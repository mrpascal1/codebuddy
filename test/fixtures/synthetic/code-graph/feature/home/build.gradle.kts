plugins { id("com.android.library") }
android { namespace = "com.ex.feature.home" }
dependencies {
    implementation(project(":core:data"))
    implementation(project(":core:ui"))
    testImplementation("junit:junit:4.13.2")
}
