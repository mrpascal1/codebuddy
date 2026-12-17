package com.ex.app

import android.app.Activity
import com.ex.feature.home.HomeScreen
import com.ex.ui.AppButton
import com.ex.ui.R as UiR

class MainActivity : Activity() {
    fun show() {
        HomeScreen(TODO())
        AppButton(getString(UiR.string.ok))
        Config.ENDPOINT
    }
}
