package com.ex.app

import com.ex.core.Dep1
import com.ex.core.Leaf

class Screen {
    private val leaf = Leaf()

    fun title(): String = leaf.name()

    class Row {
        fun render(d: Dep1): Int = d.go()
    }
}
