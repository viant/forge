package com.viant.forgeandroid.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import com.viant.forgeandroid.runtime.DataSourceContext
import com.viant.forgeandroid.runtime.UserClipboardWrite
import com.viant.forgeandroid.runtime.ForgeRuntime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive

/** Only call the returned factory from an enabled control's native click callback. */
@Composable
internal fun clipboardForClick(
    runtime: ForgeRuntime, source: DataSourceContext?, enabled: Boolean, dialog: DialogPresentation? = LocalDialogPresentation.current
): () -> UserClipboardWrite? {
    if (source == null || LocalInspectionMode.current) return { null }
    val view = LocalView.current
    val clipboard = LocalClipboardManager.current
    val scope = key(source.form) { rememberCoroutineScope() }
    val available = rememberUpdatedState(enabled)
    val metadata = source.window.metadata.peek()
    val form = source.form.peek()
    val windowForm = source.window.peekWindowForm()
    fun current() = scope.isActive && available.value && dialog?.isCurrent() != false &&
        view.isAttachedToWindow && view.isShown && view.hasWindowFocus() && !view.isInEditMode &&
        source.window.metadata.peek() === metadata && source.form.peek() === form &&
        source.window.peekWindowForm() === windowForm
    return {
        if (current()) UserClipboardWrite(runtime, source, Dispatchers.Main.immediate, ::current) {
            clipboard.setText(AnnotatedString(it))
        } else null
    }
}
