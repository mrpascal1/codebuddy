plugins { id("com.android.application") }
android {
    namespace = "com.ex.app"
    flavorDimensions += "tier"
    productFlavors {
        create("free") { dimension = "tier" }
        create("paid") { dimension = "tier" }
    }
}
dependencies {
    implementation(project(":feature:home"))
    implementation(project(":core:data"))
}
