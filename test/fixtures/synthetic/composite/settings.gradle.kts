pluginManagement {
    includeBuild("build-logic")
}
rootProject.name = "composite"
includeBuild("libs-build") {
    dependencySubstitution {
        substitute(module("org.legacy:old-name")).using(project(":legacy"))
    }
}
include(":app", ":feature:home")
project(":feature:home").projectDir = file("features/home")
