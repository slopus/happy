package com.slopus.happy.ui.components

import com.slopus.happy.ui.tablet.BackOrSidebarToggle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth

/**
 * A stack screen: the header on glass over the content
 * ([GlassBarScreen]), on [ground] (home's own surface unless the page
 * is drawn on another), kept clear of the navigation bar. A list that
 * claims the header's room ([ItemList], [barInsetTop]) runs under it and
 * goes soft behind it; other content starts below it. Only a
 * screen with a text field of its own sets [avoidKeyboard] and shrinks above
 * the keyboard; the others stay put when a keyboard opens over them (a
 * dialog's, say).
 */
@Composable
fun Screen(
    header: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    avoidKeyboard: Boolean = false,
    ground: Color = HappyTheme.colors.surface,
    content: @Composable BoxScope.() -> Unit,
) {
    GlassBarScreen(header, ground, modifier.fillMaxSize().background(ground)) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(if (avoidKeyboard) WindowInsets.navigationBars.union(WindowInsets.ime) else WindowInsets.navigationBars),
            content = content,
        )
    }
}

/**
 * A pushed screen's header: back arrow and title. Start-aligned, it is the
 * [TopBar] every agent screen has (home's, its settings'): the
 * arrow in the navigation slot on the 16 keyline, the title in Material's
 * title large, [actions] at the end, held to the content width ([fullWidth]:
 * the window's, for a screen whose frame is the window's own). On a
 * [Screen] it is glass. [titleAlpha] is read while drawing, for a page
 * whose own large name fades the bar's title in as it scrolls under it.
 */
@Composable
fun StackHeader(
    title: String,
    onBack: () -> Unit,
    titleAlpha: (() -> Float)? = null,
    fullWidth: Boolean = false,
    /** A full-screen dialog's ✕ ([Ionicon.Close], "Close") in back's place; back still does the same. */
    closes: Boolean = false,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val colors = HappyTheme.colors
    Box(Modifier.fillMaxWidth().then(if (LocalBarOnGlass.current) Modifier else Modifier.background(colors.surface))) {
        TopBar(
            modifier = (if (fullWidth) Modifier.fillMaxWidth() else Modifier.contentMaxWidth(LocalWindowLayout.current)).testTag(HeaderTags.BAR),
            navigationIcon = {
                // The tablet main panel's root has the sidebar's toggle here instead.
                BackOrSidebarToggle {
                    IconButton(
                        onClick = {
                            // A dialog's ✕ closes the dialog: the step it is over is not left.
                            com.slopus.happy.analytics.Analytics.control(if (closes) com.slopus.happy.analytics.Control.Close else com.slopus.happy.analytics.Control.Back, leaves = !closes)
                            onBack()
                        },
                        modifier = Modifier.testTag(HeaderTags.LEFT),
                    ) {
                        Icon(
                            if (closes) Ionicon.Close else Ionicon.ArrowBack,
                            24.dp,
                            LocalContentColor.current,
                            contentDescription = stringResource(if (closes) R.string.browser_close else R.string.common_back),
                        )
                    }
                }
            },
            title = {
                Text(
                    title,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .testTag(HeaderTags.TITLE)
                        .semantics { heading() }
                        .then(if (titleAlpha != null) Modifier.graphicsLayer { alpha = titleAlpha() } else Modifier),
                )
            },
            actions = {
                // The page's own Share, where its route says what it is (a settings page).
                com.slopus.happy.ui.shares.LocalPageShare.current?.let { com.slopus.happy.ui.shares.ShareButton(it) }
                actions()
            },
        )
    }
}

/**
 * The bare RN TextInput look the onboarding and server screens use: a filled,
 * rounded box with no outline or label.
 */
@Composable
fun HappyTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    textStyle: TextStyle,
    contentPadding: PaddingValues,
    minHeight: Dp,
    cornerRadius: Dp,
    modifier: Modifier = Modifier,
    singleLine: Boolean = false,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    /** Hides what is typed, for a value no one should read over a shoulder. */
    visualTransformation: VisualTransformation = VisualTransformation.None,
    /**
     * Fixed text before what is typed, never part of it (desktop's `@` before
     * a server's name): the cursor starts after it, and it greys with the
     * placeholder while the field is empty.
     */
    prefix: String? = null,
    /** Inside the box at its end, after what is typed: a mark of what the field holds (a handle reserved). */
    trailing: (@Composable () -> Unit)? = null,
    /** What is typed and [prefix] in another ink than the input's (a reserved handle, faded). */
    textColor: Color = Color.Unspecified,
    placeholderColor: Color = HappyTheme.colors.input.placeholder,
) {
    val colors = HappyTheme.colors
    val style = textStyle.copy(color = textColor.takeOrElse { colors.input.text })
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = minHeight)
            .clip(RoundedCornerShape(cornerRadius))
            .background(colors.surfaceHigh),
        enabled = enabled,
        singleLine = singleLine,
        textStyle = style,
        cursorBrush = SolidColor(colors.text),
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        visualTransformation = visualTransformation,
        decorationBox = { inner ->
            FieldLine(value.isEmpty(), placeholder, placeholderColor, style, contentPadding, singleLine, prefix, trailing, inner)
        },
    )
}

/** [HappyTextField] over a [TextFieldValue], for a field that places its own cursor (a prefilled one, at the end). */
@Composable
fun HappyTextField(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    placeholder: String,
    textStyle: TextStyle,
    contentPadding: PaddingValues,
    minHeight: Dp,
    cornerRadius: Dp,
    modifier: Modifier = Modifier,
    singleLine: Boolean = false,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    placeholderColor: Color = HappyTheme.colors.input.placeholder,
    prefix: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    textColor: Color = Color.Unspecified,
) {
    val colors = HappyTheme.colors
    val style = textStyle.copy(color = textColor.takeOrElse { colors.input.text })
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = minHeight)
            .clip(RoundedCornerShape(cornerRadius))
            .background(colors.surfaceHigh),
        enabled = enabled,
        singleLine = singleLine,
        textStyle = style,
        cursorBrush = SolidColor(colors.text),
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        visualTransformation = visualTransformation,
        decorationBox = { inner ->
            FieldLine(value.text.isEmpty(), placeholder, placeholderColor, style, contentPadding, singleLine, prefix, trailing, inner)
        },
    )
}

/** Inside a [HappyTextField]: its prefix, what is typed or the placeholder, and what stands at its end. */
@Composable
private fun FieldLine(
    empty: Boolean,
    placeholder: String,
    placeholderColor: Color,
    style: TextStyle,
    contentPadding: PaddingValues,
    singleLine: Boolean,
    prefix: String?,
    trailing: (@Composable () -> Unit)?,
    inner: @Composable () -> Unit,
) {
    // The box's whole height, the line centred in it: the text, the prefix and the placeholder sit mid-box whatever the font's metrics.
    androidx.compose.foundation.layout.Row(
        modifier = Modifier.fillMaxWidth().padding(contentPadding),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (prefix != null) Text(text = prefix, style = style.copy(color = if (empty) placeholderColor else style.color), maxLines = 1)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            // A one-line field's placeholder stays on its line at any text size, cut short rather than wrapped.
            if (empty) Text(text = placeholder, style = style.copy(color = placeholderColor), maxLines = if (singleLine) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
            inner()
        }
        if (trailing != null) {
            androidx.compose.foundation.layout.Spacer(Modifier.width(8.dp))
            trailing()
        }
    }
}
