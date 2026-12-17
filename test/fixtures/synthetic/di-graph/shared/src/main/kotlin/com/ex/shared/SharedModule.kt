package com.ex.shared

import org.koin.core.component.KoinComponent
import org.koin.core.component.inject
import org.koin.core.context.startKoin
import org.koin.core.qualifier.named
import org.koin.dsl.module

class Clock
interface Greeter
class DefaultGreeter(private val clock: Clock, private val baseUrl: String) : Greeter
class Store(private val cache: Cache)
interface Cache

val sharedModule = module {
    single { Clock() }
    single(named("baseUrl")) { "https://example.com" }
    factory<Greeter> { DefaultGreeter(get(), get(named("baseUrl"))) }
    single { Store(get()) }
}

fun initKoin() = startKoin {
    modules(sharedModule)
}

class Screen : KoinComponent {
    private val greeter: Greeter by inject()
}
