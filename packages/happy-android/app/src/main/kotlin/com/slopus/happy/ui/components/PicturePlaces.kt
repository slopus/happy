package com.slopus.happy.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onVisibilityChanged
import com.slopus.happy.media.PicturePlace

/** Where a picture this composable reads is, for the connection's [com.slopus.happy.media.PictureQueue]; [picturePlace] keeps it. */
@Composable
fun rememberPicturePlace(): PicturePlace = remember { PicturePlace() }

/**
 * Keeps [place] as what this modifies comes on and off the screen: any of it
 * in the window counts. A row a list has composed ahead isn't placed, so it
 * isn't on screen yet.
 */
fun Modifier.picturePlace(place: PicturePlace): Modifier = onVisibilityChanged(minFractionVisible = 0f) { place.visible = it }
