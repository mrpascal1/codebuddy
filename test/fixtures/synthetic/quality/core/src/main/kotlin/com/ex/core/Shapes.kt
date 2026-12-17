package com.ex.core

import java.util.ArrayList

/** Base of a three-class chain: Base <- Mid <- Leaf. */
open class Base {
    open fun name(): String = "base"
}

open class Mid : Base() {
    override fun name(): String = "mid"
}

class Leaf : Mid() {
    override fun name(): String = "leaf"
}

interface Shape {
    fun area(): Double
}

class Square(private val side: Double) : Shape {
    override fun area(): Double = side * side
}

class Circle(private val r: Double) : Shape {
    override fun area(): Double = 3.14 * r * r
}

/** Extends a JDK class, so its depth is only known to be at least 1. */
class Names : ArrayList<String>()
