// What the app does about the phone's WebView, which Android updates apart from the system (through
// Google Play) and which can therefore be years old on a phone that never updates its apps.
//
// Two things depend on its version:
//
// - Too old to run the page at all (below MIN_VERSION, the `chrome111` target Vite builds for): the
//   scripts do not parse and the window stays empty. The person gets a dialog that says so and opens
//   the component's page in Google Play.
// - Old enough not to know the system bars and the keyboard (below INSETS_VERSION): its
//   `env(safe-area-inset-*)` carries only the display cutout, so the tab bar would lie under the
//   navigation bar, and the keyboard would cover the fields of a sheet. The page reads both edges
//   through `--safe-top` / `--safe-bottom` (src/index.css), so those two are set from here, and the
//   keyboard shrinks the content.

package com.moonyfinance.mobile

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.appcompat.app.AlertDialog
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.util.Locale

internal object WebViewSupport {
    /** Vite's default build target, chrome111 ("baseline widely available"); vite.config.ts sets no other. */
    const val MIN_VERSION = 111

    /** The first WebView whose page gets the system bars (136) and the keyboard (139) by itself, with a margin. */
    const val INSETS_VERSION = 140

    /** "124.0.6367.219" -> 124; null for a version that does not start with a number. */
    fun majorVersion(versionName: String?): Int? =
        versionName?.substringBefore('.')?.trim()?.toIntOrNull()

    private fun currentVersion(activity: Activity): Int? =
        majorVersion(WebViewCompat.getCurrentWebViewPackage(activity)?.versionName)

    /** Tells the person to update the component when the page cannot run. An unknown version passes. */
    fun warnWhenTooOld(activity: Activity) {
        val version = currentVersion(activity) ?: return
        if (version >= MIN_VERSION) return
        val component = WebViewCompat.getCurrentWebViewPackage(activity)?.packageName ?: return
        AlertDialog.Builder(activity)
            .setTitle(R.string.webview_outdated_title)
            .setMessage(R.string.webview_outdated_message)
            .setCancelable(false)
            .setPositiveButton(R.string.webview_outdated_update) { _, _ ->
                openStorePage(activity, component)
                activity.finish()
            }
            .setNegativeButton(R.string.webview_outdated_close) { _, _ -> activity.finish() }
            .show()
    }

    private fun openStorePage(activity: Activity, component: String) {
        val pages = listOf(
            "market://details?id=$component",
            "https://play.google.com/store/apps/details?id=$component",
        )
        for (page in pages) {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(page)))
                return
            } catch (_: ActivityNotFoundException) {
                // No store app: the browser takes the second one.
            }
        }
    }

    /** Hands the system bars and the keyboard to a page whose WebView does not report them. */
    fun supplyInsets(activity: Activity, webView: WebView) {
        val version = currentVersion(activity) ?: return
        if (version >= INSETS_VERSION) return

        val edges = PageEdges(activity.resources.displayMetrics.density)
        // The page asks for the values as it starts, and gets the later ones pushed: whichever comes
        // first, the window's insets or the document, the page ends up with the right ones.
        webView.addJavascriptInterface(edges, PageEdges.NAME)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, PageEdges.START_SCRIPT, setOf("*"))
        }

        val content = activity.findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            view.setPadding(bars.left, 0, bars.right, keyboard)
            // With the keyboard up the page ends above it, so nothing is left to clear at the bottom.
            edges.set(bars.top, if (keyboard > 0) 0 else bars.bottom)
            webView.evaluateJavascript(edges.script(), null)
            // The keyboard is cleared here, so the WebView must not clear it a second time
            WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build()
        }
        ViewCompat.requestApplyInsets(content)
    }
}

/** The page's top and bottom edge in CSS pixels, as `--safe-top` and `--safe-bottom`. */
internal class PageEdges(private val density: Float) {
    @Volatile private var top = 0f

    @Volatile private var bottom = 0f

    fun set(topPx: Int, bottomPx: Int) {
        top = topPx / density
        bottom = bottomPx / density
    }

    fun script(): String = "(function(){var s=document.documentElement&&document.documentElement.style;" +
        "if(s){s.setProperty('--safe-top','${css(top)}');s.setProperty('--safe-bottom','${css(bottom)}')}})()"

    /** Called by the page (START_SCRIPT), on a WebView thread. Two numbers, nothing else. */
    @JavascriptInterface
    fun read(): String = "${css(top)} ${css(bottom)}"

    // ROOT: a phone set to Czech would write "24,5px".
    private fun css(value: Float): String = String.format(Locale.ROOT, "%.2fpx", value)

    companion object {
        const val NAME = "MoonyPageEdges"

        val START_SCRIPT = """
            (function () {
              function apply() {
                var root = document.documentElement;
                if (!root || !window.$NAME) return;
                var edges = window.$NAME.read().split(' ');
                root.style.setProperty('--safe-top', edges[0]);
                root.style.setProperty('--safe-bottom', edges[1]);
              }
              apply();
              document.addEventListener('DOMContentLoaded', apply);
            })();
        """.trimIndent()
    }
}
