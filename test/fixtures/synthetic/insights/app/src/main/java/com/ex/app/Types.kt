package com.ex.app

import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

class Clock
class Logger
class Screen
interface Gone

@Singleton
class Repo @Inject constructor(val screen: Screen, val clock: Clock)

class Ping @Inject constructor(val pong: Pong)
class Pong @Inject constructor(val ping: Ping)

class Tick @Inject constructor(val tock: Provider<Tock>)
class Tock @Inject constructor(val tick: Tick)

class Needy @Inject constructor(val gone: Gone)
