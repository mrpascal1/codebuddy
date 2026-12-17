plugins { id("com.android.library") }
android { namespace = "com.ex.data" }
dependencies {
    api(project(":core:model"))
}
