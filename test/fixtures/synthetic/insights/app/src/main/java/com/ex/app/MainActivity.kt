package com.ex.app

import androidx.activity.ComponentActivity
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var repo: Repo
    @Inject lateinit var ping: Ping
    @Inject lateinit var tick: Tick
    @Inject lateinit var needy: Needy
}
