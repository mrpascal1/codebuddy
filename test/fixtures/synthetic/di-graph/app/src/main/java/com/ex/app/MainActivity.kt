package com.ex.app

import androidx.activity.ComponentActivity
import com.ex.data.UserRepository
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

interface Tracker

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var repository: UserRepository
    @Inject lateinit var tracker: Tracker
}
