// moony-keychain, Android half. Built and run on the emulator since 2026-11-17 (privacy screen,
// status bar, backup state, the content:// copies); the biometric store and retrieve were run
// with enrolled fingerprints on 2026-12-10, in a debug and a release build
// (ADR 0026, docs/architecture/decisions/0026-device-sync-pairing.md). Not yet on a real device.
//
// One secret per key: an AndroidKeyStore AES-256-GCM key per entry that needs strong biometry
// for every use and dies when the biometric enrolment changes, and the ciphertext (IV first) in
// app-private, never-backed-up storage. Every use of the key, encrypting included, goes through
// a BiometricPrompt with a CryptoObject.
//
// Also the privacy screen: an opaque cover over the window while the activity is paused (the app's
// canvas with the brand mark in the middle), and on Android 13+ no recents screenshot at all. No
// FLAG_SECURE, so the person can still take screenshots.
//
// And the status bar style: dark or light icons to match the app's theme (`setStatusBarStyle`).
//
// And device sync's binding and private clipboard, the Android half of what the iPhone does with
// its Secure Enclave and `.localOnly` pasteboard (`bindSeal` / `bindOpen`, `copySecretText` /
// `clearClipboardIfUnchanged`; see "Device sync" below). Rust-only: none of the four is in the
// plugin's permission list, so the webview cannot call them.
//
// And the question for local network access before the phone talks to a sync server at home
// (`ensureLocalNetwork`, Android 17 and later).

package com.moonyfinance.keychain

import android.app.Activity
import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.Command
import app.tauri.PermissionState
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.KeyStore
import java.security.SecureRandom
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val TAG = "MoonyKeychain"
private const val KEYSTORE = "AndroidKeyStore"
private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val KEY_ALIAS_PREFIX = "com.moonyfinance.mobile.keychain/"
private const val STORE_DIR = "moony-keychain"
private const val GCM_TAG_BITS = 128
private const val GCM_IV_BYTES = 12
// Where a copy from a content:// URI is written before it moves into its folder (app cache).
private const val INCOMING_DIR = "moony-incoming"
// The longest file name a copy gets, in UTF-8 bytes.
private const val MAX_NAME_BYTES = 200

// Device sync's binding: one AES-256-GCM key in the Android Keystore that never leaves this
// phone and needs no prompt, and the blob it seals: the format byte, the IV, the box (32 bytes
// and the tag).
private const val BINDING_KEY_ALIAS = "com.moonyfinance.mobile.sync-binding"
private const val BINDING_FORMAT: Byte = 0x41
private const val BINDING_SECRET_BYTES = 32
private const val BINDING_BLOB_BYTES = 1 + GCM_IV_BYTES + BINDING_SECRET_BYTES + GCM_TAG_BITS / 8
// The stages a binding can fail at, as the iPhone names them (`BindStage` in the Rust models).
private const val STAGE_SEAL = "seal"
private const val STAGE_PARSE = "parse"
private const val STAGE_RESTORE = "restore"
private const val STAGE_OPEN = "open"
// The recovery code's clip: hidden from the system's clipboard preview and from keyboards that
// honour the flag (`ClipDescription.EXTRA_IS_SENSITIVE`, Android 13; the name is the constant's
// value, so older versions just carry an extra they ignore), and marked with the token of its copy.
private const val CLIP_SENSITIVE_EXTRA = "android.content.extra.IS_SENSITIVE"
private const val CLIP_TOKEN_EXTRA = "com.moonyfinance.mobile.clip-token"

// Android 17 (API 37) lets an app that targets it reach addresses on the local network only
// with this runtime permission (`Manifest.permission.ACCESS_LOCAL_NETWORK`, named here by its
// value because the plugin compiles against an older SDK). Declared in the app's manifest.
private const val LOCAL_NETWORK_PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"
private const val LOCAL_NETWORK_ALIAS = "localNetwork"
private const val LOCAL_NETWORK_API = 37

// The privacy cover: the brand mark's side, as on the web cover and the iPhone.
private const val COVER_MARK_DP = 72

// Rejection codes. The Rust side parses them with `KeychainError::from_rejection`.
private const val CODE_INVALIDATED = "invalidated"
private const val CODE_CANCELLED = "cancelled"
private const val CODE_UNAVAILABLE = "unavailable"
private const val CODE_FAILED = "failed"

@InvokeArg
class StoreArgs {
    lateinit var key: String
    lateinit var value: String
    // The prompt title ("Turn on biometric unlock"); the app label when missing.
    var reason: String? = null
}

@InvokeArg
class RetrieveArgs {
    lateinit var key: String
    lateinit var reason: String
}

@InvokeArg
class RemoveArgs {
    lateinit var key: String
}

@InvokeArg
class PrivacyScreenArgs {
    var enabled: Boolean = true
}

@InvokeArg
class StatusBarStyleArgs {
    // The app's resolved theme: "light" or "dark".
    lateinit var theme: String
}

@InvokeArg
class CopyFromUriArgs {
    // A content:// URI the system handed over (a picked file, a shared or opened statement).
    lateinit var uri: String
    // The app-private folder the copy goes into (Rust picks it; the inbox folder).
    lateinit var dir: String
    // The largest copy accepted, in bytes; 0 for no limit (a picked backup can be large).
    var maxBytes: Long = 0
}

@InvokeArg
class CopyToUriArgs {
    // A staged export inside the app (Rust checked it is one).
    lateinit var path: String
    // The content:// URI of the document the person created in the save picker.
    lateinit var uri: String
}

@InvokeArg
class BindSealArgs {
    // The binding's 32-byte value, base64.
    lateinit var secret: String
}

@InvokeArg
class BindOpenArgs {
    // A blob `bindSeal` answered, base64.
    lateinit var blob: String
}

@InvokeArg
class CopySecretTextArgs {
    lateinit var text: String
}

@InvokeArg
class ClearClipboardArgs {
    // The token `copySecretText` answered.
    var token: Long = 0
}

@TauriPlugin(
    permissions = [
        Permission(strings = [LOCAL_NETWORK_PERMISSION], alias = LOCAL_NETWORK_ALIAS)
    ]
)
class KeychainPlugin(private val activity: Activity) : Plugin(activity) {
    // UI thread only.
    private var privacyScreenEnabled = true
    private var privacyOverlay: View? = null
    // The app's resolved theme ("light" or "dark") once the app has named it (`setStatusBarStyle`):
    // the person may have chosen one against the system's, and the cover follows the app.
    private var appTheme: String? = null

    // The token of a recovery code whose clear could not be checked from the background; the
    // clear is tried again when the window has focus (`clearOwedClip`).
    @Volatile
    private var owedClipClear: Long? = null

    override fun load(webView: WebView) {
        super.load(webView)
        activity.runOnUiThread {
            applyRecentsScreenshotPolicy()
            applyRecentsPageColour()
            // Android 10+ shows the clipboard only to the app in focus: a clear owed from the
            // background is settled when the person comes back.
            activity.window?.decorView?.viewTreeObserver?.addOnWindowFocusChangeListener { focused ->
                if (focused) clearOwedClip()
            }
        }
        // Before any copy of this process starts: what an earlier one left half-written
        Thread {
            File(activity.cacheDir, INCOMING_DIR).listFiles()?.forEach { it.delete() }
        }.start()
    }

    // ---- Commands ----

    @Command
    fun status(invoke: Invoke) {
        guarded(invoke) {
            val result = JSObject()
            result.put(
                "available",
                BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) ==
                    BiometricManager.BIOMETRIC_SUCCESS
            )
            result.put("biometryType", biometryType())
            invoke.resolve(result)
        }
    }

    @Command
    fun store(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(StoreArgs::class.java)
            val key = args.key
            val plaintext = args.value.toByteArray(Charsets.UTF_8)
            val title = args.reason?.takeIf { it.isNotBlank() } ?: appLabel()

            if (BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) !=
                BiometricManager.BIOMETRIC_SUCCESS
            ) {
                reject(invoke, CODE_UNAVAILABLE, "Strong biometry is unavailable")
                return@guarded
            }

            // Replace, never update: the new key binds to today's enrolment. A cancelled prompt
            // leaves nothing stored, like on iOS after a failed add.
            removeEntry(key)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, createKey(keyAlias(key)))

            prompt(invoke, title, cipher) { authenticated ->
                val iv = authenticated.iv
                if (iv.size != GCM_IV_BYTES) {
                    throw IOException("Unexpected GCM IV length ${iv.size}")
                }
                writeBlob(key, iv + authenticated.doFinal(plaintext))
                invoke.resolve()
            }
        }
    }

    @Command
    fun retrieve(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(RetrieveArgs::class.java)
            val key = args.key
            val reason = args.reason

            val blob = readBlob(key)
            if (blob == null) {
                // Nothing stored under this key: answer without prompting.
                invoke.resolve(JSObject().apply { put("value", JSONObject.NULL) })
                return@guarded
            }
            if (blob.size <= GCM_IV_BYTES) {
                reject(invoke, CODE_FAILED, "The stored secret is truncated")
                return@guarded
            }

            // Removing the lock screen deletes auth-bound keys outright.
            val secretKey = loadKey(keyAlias(key))
            if (secretKey == null) {
                reject(invoke, CODE_INVALIDATED, "The key behind the secret no longer exists")
                return@guarded
            }

            val cipher = Cipher.getInstance(TRANSFORMATION)
            try {
                cipher.init(
                    Cipher.DECRYPT_MODE,
                    secretKey,
                    GCMParameterSpec(GCM_TAG_BITS, blob, 0, GCM_IV_BYTES)
                )
            } catch (e: KeyPermanentlyInvalidatedException) {
                reject(invoke, CODE_INVALIDATED, "The biometric enrolment changed since the secret was stored")
                return@guarded
            }

            when (BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG)) {
                BiometricManager.BIOMETRIC_SUCCESS -> Unit
                BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> {
                    reject(invoke, CODE_INVALIDATED, "Every biometric enrolment was removed")
                    return@guarded
                }
                else -> {
                    reject(invoke, CODE_UNAVAILABLE, "Strong biometry is unavailable")
                    return@guarded
                }
            }

            prompt(invoke, reason, cipher) { authenticated ->
                val plaintext = authenticated.doFinal(blob, GCM_IV_BYTES, blob.size - GCM_IV_BYTES)
                invoke.resolve(JSObject().apply { put("value", String(plaintext, Charsets.UTF_8)) })
            }
        }
    }

    @Command
    fun remove(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(RemoveArgs::class.java)
            if (removeEntry(args.key)) {
                invoke.resolve()
            } else {
                reject(invoke, CODE_FAILED, "Could not delete the stored secret")
            }
        }
    }

    @Command
    fun setPrivacyScreen(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(PrivacyScreenArgs::class.java)
            val enabled = args.enabled
            activity.runOnUiThread {
                privacyScreenEnabled = enabled
                applyRecentsScreenshotPolicy()
                if (!enabled) {
                    hidePrivacyScreen()
                }
            }
            // Answer at once: a Rust caller blocks on the answer.
            invoke.resolve()
        }
    }

    /**
     * On Android keeping the app data out of device backups is not a per-folder flag but the app
     * manifest: `android:allowBackup="false"` plus `fullBackupContent` and `dataExtractionRules`
     * that exclude every domain (gen/android). Nothing to set per path, so this answers whether the
     * manifest turned backup off: `excluded: false` only if a build ever drops that attribute, and
     * the Rust side then logs it instead of claiming the exclusion.
     */
    @Command
    fun excludeFromBackup(invoke: Invoke) {
        guarded(invoke) {
            val backupAllowed =
                (activity.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP) != 0
            invoke.resolve(JSObject().apply { put("excluded", !backupAllowed) })
        }
    }

    // ---- Files from and to content:// URIs ----
    //
    // A copy is written into `INCOMING_DIR` next to the target folder and moved into it only when
    // complete, so the inbox never holds a half-written file (its startup sweep removes every file
    // there). What a killed process left in `INCOMING_DIR` is removed when the plugin loads.
    //
    // Android hands picked, shared and opened files over as content:// URIs that only the
    // ContentResolver reads, and the save picker returns the URI of an empty document. Rust works
    // with paths, so these two copy between a URI and a file inside the app. Rust-only (not in the
    // plugin's ACL): Rust decides which folder a copy lands in and which staged file may leave.
    // The copies run off the UI thread (a backup archive can be large). Neither logs the URI or
    // the name: they name the person's bank files.

    /** Copies the document at `uri` into `dir` under its display name; answers the new path. */
    @Command
    fun copyFromUri(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(CopyFromUriArgs::class.java)
            val uri = Uri.parse(args.uri)
            val dir = File(args.dir)
            val maxBytes = args.maxBytes
            background(invoke) {
                val incoming = File(activity.cacheDir, INCOMING_DIR)
                if (!dir.isDirectory && !dir.mkdirs() || !incoming.isDirectory && !incoming.mkdirs()) {
                    throw IOException("Could not create the inbox folder")
                }
                val partial = File.createTempFile("copy", ".part", incoming)
                try {
                    val input = activity.contentResolver.openInputStream(uri)
                        ?: throw IOException("The provider gave no stream")
                    input.use { source ->
                        FileOutputStream(partial).use { sink -> copyCapped(source, sink, maxBytes) }
                    }
                    val target = reserveUniqueFile(dir, safeFileName(displayName(uri)))
                    if (!partial.renameTo(target)) {
                        target.delete()
                        throw IOException("Could not move the copy into the inbox")
                    }
                    invoke.resolve(JSObject().apply { put("path", target.absolutePath) })
                } finally {
                    partial.delete()
                }
            }
        }
    }

    /** Writes the file at `path` into the document at `uri`, replacing what it held. */
    @Command
    fun copyToUri(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(CopyToUriArgs::class.java)
            val source = File(args.path)
            val uri = Uri.parse(args.uri)
            background(invoke) {
                try {
                    val output = openForWrite(uri) ?: throw IOException("The provider gave no stream")
                    output.use { sink -> FileInputStream(source).use { it.copyTo(sink) } }
                } catch (e: Throwable) {
                    // The picker has already created the document: a truncated backup or key must
                    // not stay where the person would later trust it. Best effort.
                    try {
                        DocumentsContract.deleteDocument(activity.contentResolver, uri)
                    } catch (_: Throwable) {
                    }
                    throw e
                }
                invoke.resolve()
            }
        }
    }

    /** "wt" truncates; a provider without it (some cloud ones) gets "w" on a fresh document. */
    private fun openForWrite(uri: Uri): OutputStream? =
        try {
            activity.contentResolver.openOutputStream(uri, "wt")
        } catch (e: IllegalArgumentException) {
            activity.contentResolver.openOutputStream(uri, "w")
        } catch (e: UnsupportedOperationException) {
            activity.contentResolver.openOutputStream(uri, "w")
        }

    private fun displayName(uri: Uri): String? =
        try {
            activity.contentResolver
                .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
        } catch (e: Exception) {
            null
        } ?: uri.lastPathSegment

    /** Copies `source` into `sink`, failing once more than `maxBytes` (when > 0) came through. */
    private fun copyCapped(source: InputStream, sink: OutputStream, maxBytes: Long) {
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            val read = source.read(buffer)
            if (read < 0) return
            total += read
            if (maxBytes > 0 && total > maxBytes) throw IOException("The file is too large")
            sink.write(buffer, 0, read)
        }
    }

    /**
     * A plain file name: no folders, no hidden-file dot first, at most 200 UTF-8 bytes (ext4 allows
     * 255, and " (n)" may be added) with the extension kept (the import reads the extension to
     * tell a PDF or a photo from a statement), never cut inside a surrogate pair.
     */
    private fun safeFileName(name: String?): String {
        val base = name
            ?.substringAfterLast('/')
            ?.replace(Regex("[\\u0000-\\u001f\\\\:*?\"<>|]"), "_")
            ?.trim()
            ?.trimStart('.')
            .orEmpty()
        if (base.isEmpty()) return "statement"
        if (utf8Length(base) <= MAX_NAME_BYTES) return base
        val dot = base.lastIndexOf('.')
        val ext = if (dot > 0 && base.length - dot <= 10) base.substring(dot) else ""
        var stem = base.substring(0, base.length - ext.length)
        while (stem.isNotEmpty() && utf8Length(stem + ext) > MAX_NAME_BYTES) {
            stem = stem.dropLast(if (stem.length >= 2 && stem[stem.length - 1].isLowSurrogate()) 2 else 1)
        }
        return stem + ext
    }

    private fun utf8Length(text: String): Int = text.toByteArray(Charsets.UTF_8).size

    /**
     * Creates and answers `name`, or `name (2)`, `name (3)`, ... when an earlier copy still sits in
     * `dir`; `createNewFile` claims the name, so two copies at once never get the same one.
     */
    private fun reserveUniqueFile(dir: File, name: String): File {
        val dot = name.lastIndexOf('.')
        val stem = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var n = 1
        while (true) {
            val candidate = File(dir, if (n == 1) name else "$stem ($n)$ext")
            if (candidate.createNewFile()) return candidate
            n += 1
        }
    }

    /**
     * Runs `body` on a fresh thread, rejecting with the class name only; any `Throwable`, so the
     * Rust caller blocked on the answer is never left waiting.
     */
    private fun background(invoke: Invoke, body: () -> Unit) {
        Thread {
            try {
                body()
            } catch (e: Throwable) {
                reject(invoke, CODE_FAILED, "File copy failed: ${e.javaClass.simpleName}")
            }
        }.start()
    }

    /** Dark status bar icons over the light theme, light icons over the dark one. */
    @Command
    fun setStatusBarStyle(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(StatusBarStyleArgs::class.java)
            val light = args.theme == "light"
            activity.runOnUiThread {
                appTheme = args.theme
                applyRecentsPageColour()
                val window = activity.window
                val controller = WindowInsetsControllerCompat(window, window.decorView)
                controller.isAppearanceLightStatusBars = light
            }
            invoke.resolve()
        }
    }

    // ---- Device sync: the binding and the private clipboard ----
    //
    // The binding seals 32 bytes to this phone: an AES-256-GCM key made in the Android Keystore
    // (hardware-backed where the phone has a TEE or StrongBox; never exportable), used without a
    // prompt, as on the iPhone. A profile folder that reaches another phone finds no such key there,
    // or another one, and its blob does not open: `notThisDevice`, a re-join. One key for every
    // seal: the Keystore removes it when the app is uninstalled or its data is cleared, which is
    // when the sealed blob goes too.
    //
    // Both answer a reply, never a rejection, for a failure of the Keystore (as the Swift side
    // does): `value` (base64), or `failure` with the stage, whether it means "not this device",
    // and the exception's class. Kotlin decides `notThisDevice` because the meaning sits in the
    // exception types: a blob that is not ours, a key that is gone or was replaced, a box the key
    // does not open. Anything else (the Keystore daemon busy, a provider error) says nothing about
    // the key and is a failure of the moment; Rust re-joins after three such starts in a row.
    // Nothing here logs the value, the blob or a path.

    @Command
    fun bindSeal(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(BindSealArgs::class.java)
            val secret = try {
                Base64.decode(args.secret, Base64.DEFAULT)
            } catch (e: IllegalArgumentException) {
                reject(invoke, CODE_FAILED, "Invalid arguments: the binding is not base64")
                return@guarded
            }
            try {
                if (secret.size != BINDING_SECRET_BYTES) {
                    reject(invoke, CODE_FAILED, "Invalid arguments: the binding is not 32 bytes")
                    return@guarded
                }
                val blob = try {
                    val cipher = Cipher.getInstance(TRANSFORMATION)
                    cipher.init(Cipher.ENCRYPT_MODE, bindingKeyForSeal())
                    val iv = cipher.iv
                    if (iv.size != GCM_IV_BYTES) {
                        throw IOException("Unexpected GCM IV length ${iv.size}")
                    }
                    byteArrayOf(BINDING_FORMAT) + iv + cipher.doFinal(secret)
                } catch (e: Exception) {
                    resolveBindingFailure(invoke, STAGE_SEAL, false, e)
                    return@guarded
                }
                invoke.resolve(
                    JSObject().apply { put("value", Base64.encodeToString(blob, Base64.NO_WRAP)) }
                )
            } finally {
                secret.fill(0)
            }
        }
    }

    @Command
    fun bindOpen(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(BindOpenArgs::class.java)
            val blob = try {
                Base64.decode(args.blob, Base64.DEFAULT)
            } catch (e: IllegalArgumentException) {
                reject(invoke, CODE_FAILED, "Invalid arguments: the blob is not base64")
                return@guarded
            }
            // Another platform's blob (a folder moved here from a computer) or a damaged one
            if (blob.size != BINDING_BLOB_BYTES || blob[0] != BINDING_FORMAT) {
                resolveBindingFailure(invoke, STAGE_PARSE, true, null)
                return@guarded
            }
            val key = try {
                loadKey(BINDING_KEY_ALIAS)
            } catch (e: Exception) {
                // The Keystore wraps a busy backend and a system error in the same
                // UnrecoverableKeyException as a key it can never give back, so only a key it
                // names as permanently invalidated reads as gone. A blob from another phone never
                // comes here: it finds no key, or a key that does not open it.
                val gone = e is UnrecoverableKeyException &&
                    e.cause is KeyPermanentlyInvalidatedException
                resolveBindingFailure(invoke, STAGE_RESTORE, gone, e)
                return@guarded
            }
            if (key == null) {
                // No binding key on this phone: the blob was sealed elsewhere, or the app's data
                // was cleared since
                resolveBindingFailure(invoke, STAGE_RESTORE, true, null)
                return@guarded
            }
            val secret = try {
                val cipher = Cipher.getInstance(TRANSFORMATION)
                cipher.init(
                    Cipher.DECRYPT_MODE,
                    key,
                    GCMParameterSpec(GCM_TAG_BITS, blob, 1, GCM_IV_BYTES)
                )
                cipher.doFinal(blob, 1 + GCM_IV_BYTES, blob.size - 1 - GCM_IV_BYTES)
            } catch (e: AEADBadTagException) {
                // Sealed by another key: another phone's blob
                resolveBindingFailure(invoke, STAGE_OPEN, true, e)
                return@guarded
            } catch (e: KeyPermanentlyInvalidatedException) {
                resolveBindingFailure(invoke, STAGE_OPEN, true, e)
                return@guarded
            } catch (e: Exception) {
                resolveBindingFailure(invoke, STAGE_OPEN, false, e)
                return@guarded
            }
            try {
                invoke.resolve(
                    JSObject().apply { put("value", Base64.encodeToString(secret, Base64.NO_WRAP)) }
                )
            } finally {
                secret.fill(0)
            }
        }
    }

    private fun resolveBindingFailure(
        invoke: Invoke,
        stage: String,
        notThisDevice: Boolean,
        error: Exception?
    ) {
        val name = error?.javaClass?.simpleName ?: "none"
        Log.w(TAG, "${invoke.command} failed at $stage (notThisDevice=$notThisDevice): $name")
        val failure = JSObject().apply {
            put("stage", stage)
            put("notThisDevice", notThisDevice)
            put("error", name)
        }
        invoke.resolve(JSObject().apply { put("failure", failure) })
    }

    /**
     * The key a seal uses: the one this phone has, or a new one. An entry the Keystore cannot
     * load is replaced: every seal writes a new blob, so nothing sealed before is still needed.
     */
    private fun bindingKeyForSeal(): SecretKey {
        val existing = try {
            loadKey(BINDING_KEY_ALIAS)
        } catch (e: Exception) {
            Log.w(TAG, "The binding key could not be loaded and is replaced: ${e.javaClass.simpleName}")
            keyStore().deleteEntry(BINDING_KEY_ALIAS)
            null
        }
        return existing ?: createBindingKey()
    }

    private fun createBindingKey(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(
            BINDING_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(spec)
        return generator.generateKey()
    }

    /**
     * Puts the recovery code on the clipboard as a sensitive clip (no preview of its text in the
     * system's "copied" overlay on Android 13+) marked with a new token, and answers the token
     * `clearClipboardIfUnchanged` takes. The text is never logged.
     */
    @Command
    fun copySecretText(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(CopySecretTextArgs::class.java)
            // 52 bits: a whole number every JSON reader keeps exact, and never 0
            val token = (SecureRandom().nextLong() ushr 12) or 1L
            val clip = ClipData.newPlainText(appLabel(), args.text)
            clip.description.extras = PersistableBundle().apply {
                putBoolean(CLIP_SENSITIVE_EXTRA, true)
                putLong(CLIP_TOKEN_EXTRA, token)
            }
            owedClipClear = null
            clipboard().setPrimaryClip(clip)
            invoke.resolve(JSObject().apply { put("token", token) })
        }
    }

    /**
     * Empties the clipboard if it still holds the clip `copySecretText` made under `token`;
     * answers whether it did. Android 10+ shows the clipboard only to the app in focus, so from
     * the background the clip cannot be checked: the clear is then owed and done when the window
     * has focus again, if the clip is still ours (the answer is `cleared: false`). Never clears
     * a clip it cannot see: that could be something the person copied elsewhere since.
     */
    @Command
    fun clearClipboardIfUnchanged(invoke: Invoke) {
        guarded(invoke) {
            val args = invoke.parseArgs(ClearClipboardArgs::class.java)
            val cleared = when (clipState(args.token)) {
                ClipState.OURS -> {
                    owedClipClear = null
                    emptyClipboard()
                    true
                }
                ClipState.HIDDEN -> {
                    owedClipClear = args.token
                    false
                }
                ClipState.OTHER -> {
                    owedClipClear = null
                    false
                }
            }
            invoke.resolve(JSObject().apply { put("cleared", cleared) })
        }
    }

    private enum class ClipState { OURS, OTHER, HIDDEN }

    private fun clipboard(): ClipboardManager =
        activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    /** Whether the clipboard holds the clip copied under `token`, something else, or cannot be seen. */
    private fun clipState(token: Long): ClipState {
        val description = try {
            clipboard().primaryClipDescription
        } catch (e: Exception) {
            null
        }
        if (description == null) {
            // Nothing on the clipboard, or nothing this app may see right now
            return if (activity.hasWindowFocus()) ClipState.OTHER else ClipState.HIDDEN
        }
        val marked = description.extras?.getLong(CLIP_TOKEN_EXTRA, 0L) ?: 0L
        return if (marked == token) ClipState.OURS else ClipState.OTHER
    }

    private fun emptyClipboard() {
        val clipboard = clipboard()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            clipboard.clearPrimaryClip()
        } else {
            clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
        }
    }

    /** The window has focus again: settle a clear owed from the background. UI thread. */
    private fun clearOwedClip() {
        val token = owedClipClear ?: return
        try {
            when (clipState(token)) {
                ClipState.OURS -> {
                    owedClipClear = null
                    emptyClipboard()
                    Log.i(TAG, "Cleared the copied recovery code from the clipboard")
                }
                ClipState.OTHER -> owedClipClear = null
                ClipState.HIDDEN -> Unit
            }
        } catch (e: Exception) {
            Log.w(TAG, "The clipboard could not be cleared: ${e.javaClass.simpleName}")
        }
    }

    // ---- Local network access (a sync server at home) ----

    /**
     * Makes sure the app may reach the local network, asking the person when it may not yet:
     * answers `granted`. Before Android 17, and for a build that targets an older SDK, the
     * INTERNET permission covers the local network and nothing is asked. The system shows its
     * prompt at most twice; after that a refusal is answered at once, and the person allows
     * "Nearby devices" for Moony in the phone's Settings. Rust-only, called before the phone first
     * talks to a sync server whose address is on the local network.
     */
    @Command
    fun ensureLocalNetwork(invoke: Invoke) {
        guarded(invoke) {
            if (!localNetworkNeedsPermission() ||
                ContextCompat.checkSelfPermission(activity, LOCAL_NETWORK_PERMISSION) ==
                PackageManager.PERMISSION_GRANTED
            ) {
                invoke.resolve(JSObject().apply { put("granted", true) })
                return@guarded
            }
            requestPermissionForAlias(LOCAL_NETWORK_ALIAS, invoke, "localNetworkAnswered")
        }
    }

    @PermissionCallback
    fun localNetworkAnswered(invoke: Invoke) {
        val granted = getPermissionState(LOCAL_NETWORK_ALIAS) == PermissionState.GRANTED
        if (!granted) Log.i(TAG, "Local network access was not allowed")
        invoke.resolve(JSObject().apply { put("granted", granted) })
    }

    private fun localNetworkNeedsPermission(): Boolean =
        Build.VERSION.SDK_INT >= LOCAL_NETWORK_API &&
            activity.applicationInfo.targetSdkVersion >= LOCAL_NETWORK_API

    // ---- Privacy screen ----
    //
    // The cover is the app's canvas with the brand mark in the middle of the window, as the web
    // cover under it (`BackgroundLock` in src/mobile/MobileApp.tsx) and the iPhone's draw it.
    //
    // Recents on Android 13 and later: no screenshot of the app is allowed, so the system draws its
    // own plain page in the task's colours, without the mark (`applyRecentsPageColour` keeps those
    // colours the canvas of the app's theme). Allowing a screenshot of the cover alone does not
    // work: the system takes the picture as the app leaves, before a frame with the cover can reach
    // the screen (seen on Android 15, 2026-12-21). Earlier versions have no such switch: there the
    // thumbnail is whatever the window shows when the system takes it, the cover if its first frame
    // was in time.

    override fun onPause(activity: AppCompatActivity) {
        showPrivacyScreen(activity)
    }

    override fun onResume(activity: AppCompatActivity) {
        hidePrivacyScreen()
    }

    private fun showPrivacyScreen(host: Activity) {
        if (!privacyScreenEnabled || privacyOverlay != null) return
        val decor = host.window?.decorView as? ViewGroup ?: return
        val themed = coverContext(host)
        val side = (COVER_MARK_DP * host.resources.displayMetrics.density).toInt()
        val overlay = FrameLayout(themed).apply {
            setBackgroundColor(canvasColor(themed))
            isClickable = true
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            addView(
                ImageView(themed).apply { setImageResource(R.drawable.moony_keychain_mark) },
                FrameLayout.LayoutParams(side, side, Gravity.CENTER)
            )
        }
        decor.addView(
            overlay,
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        )
        privacyOverlay = overlay
    }

    private fun hidePrivacyScreen() {
        val overlay = privacyOverlay ?: return
        privacyOverlay = null
        (overlay.parent as? ViewGroup)?.removeView(overlay)
    }

    /**
     * The cover may land after the recents snapshot on some versions; Android 13+ can skip the
     * snapshot altogether (screenshots by the person stay allowed, unlike FLAG_SECURE).
     */
    private fun applyRecentsScreenshotPolicy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.setRecentsScreenshotEnabled(!privacyScreenEnabled)
        }
    }

    /**
     * Android 13+: the plain page the system draws in recents in place of a screenshot takes its
     * colours from the task, which keeps the theme the activity started with. Give it the canvas of
     * the app's theme, bars included, so that page is not a light one under a dark app (or the
     * other way round) and has no bar in another colour along its top.
     */
    private fun applyRecentsPageColour() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val canvas = canvasColor(coverContext(activity)) or 0xFF000000.toInt()
        activity.setTaskDescription(
            ActivityManager.TaskDescription.Builder()
                .setBackgroundColor(canvas)
                .setStatusBarColor(canvas)
                .setNavigationBarColor(canvas)
                .build()
        )
    }

    /**
     * The context the cover is built with: the activity's, or, once the app has named its theme,
     * one whose night mode is the app's, so colours and the mark resolve as the web page's do.
     */
    private fun coverContext(host: Activity): Context {
        val night = when (appTheme) {
            "dark" -> Configuration.UI_MODE_NIGHT_YES
            "light" -> Configuration.UI_MODE_NIGHT_NO
            else -> return host
        }
        val config = Configuration(host.resources.configuration)
        config.uiMode = (config.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
        val theme = try {
            host.packageManager.getActivityInfo(host.componentName, 0).themeResource
        } catch (e: PackageManager.NameNotFoundException) {
            host.applicationInfo.theme
        }
        return ContextThemeWrapper(host.createConfigurationContext(config), theme)
    }

    private fun canvasColor(context: Context): Int {
        val value = TypedValue()
        val resolved = context.theme.resolveAttribute(android.R.attr.colorBackground, value, true)
        if (resolved &&
            value.type >= TypedValue.TYPE_FIRST_COLOR_INT &&
            value.type <= TypedValue.TYPE_LAST_COLOR_INT
        ) {
            return value.data
        }
        val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        return if (night == Configuration.UI_MODE_NIGHT_YES) Color.BLACK else Color.WHITE
    }

    // ---- Biometric prompt ----

    private fun prompt(invoke: Invoke, title: String, cipher: Cipher, onSuccess: (Cipher) -> Unit) {
        val host = activity as? FragmentActivity
        if (host == null) {
            reject(invoke, CODE_UNAVAILABLE, "The activity cannot host a biometric prompt")
            return
        }
        host.runOnUiThread {
            val callback = object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val authenticated = result.cryptoObject?.cipher
                    if (authenticated == null) {
                        reject(invoke, CODE_FAILED, "No cipher after authentication")
                        return
                    }
                    try {
                        onSuccess(authenticated)
                    } catch (e: KeyPermanentlyInvalidatedException) {
                        reject(invoke, CODE_INVALIDATED, "The biometric enrolment changed since the secret was stored")
                    } catch (e: Exception) {
                        reject(invoke, CODE_FAILED, "Keychain operation failed: ${e.javaClass.simpleName}")
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    reject(invoke, codeForPromptError(errorCode), errString.toString())
                }

                // onAuthenticationFailed: one unrecognised attempt; the prompt stays up.
            }
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setNegativeButtonText(host.getString(android.R.string.cancel))
                .setAllowedAuthenticators(BIOMETRIC_STRONG)
                .setConfirmationRequired(false)
                .build()
            BiometricPrompt(host, ContextCompat.getMainExecutor(host), callback)
                .authenticate(info, BiometricPrompt.CryptoObject(cipher))
        }
    }

    private fun codeForPromptError(errorCode: Int): String = when (errorCode) {
        BiometricPrompt.ERROR_USER_CANCELED,
        BiometricPrompt.ERROR_NEGATIVE_BUTTON,
        BiometricPrompt.ERROR_CANCELED -> CODE_CANCELLED
        BiometricPrompt.ERROR_LOCKOUT,
        BiometricPrompt.ERROR_LOCKOUT_PERMANENT,
        BiometricPrompt.ERROR_HW_UNAVAILABLE,
        BiometricPrompt.ERROR_HW_NOT_PRESENT,
        BiometricPrompt.ERROR_NO_BIOMETRICS,
        BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL -> CODE_UNAVAILABLE
        else -> CODE_FAILED
    }

    private fun biometryType(): String {
        val pm = activity.packageManager
        val fingerprint = pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)
        val q = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
        val face = q && pm.hasSystemFeature(PackageManager.FEATURE_FACE)
        val iris = q && pm.hasSystemFeature(PackageManager.FEATURE_IRIS)
        return when {
            fingerprint && !face && !iris -> "touchId"
            face && !fingerprint && !iris -> "faceId"
            fingerprint || face || iris -> "biometric"
            else -> "none"
        }
    }

    private fun appLabel(): String = activity.applicationInfo.loadLabel(activity.packageManager).toString()

    // ---- Keystore and storage ----

    private fun createKey(alias: String): SecretKey {
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Timeout 0: strong biometry for every single use, through the CryptoObject.
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(spec.build())
        return generator.generateKey()
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun loadKey(alias: String): SecretKey? = keyStore().getKey(alias, null) as? SecretKey

    private fun keyAlias(key: String): String = KEY_ALIAS_PREFIX + key

    private fun blobFile(key: String): File {
        val dir = File(activity.noBackupFilesDir, STORE_DIR)
        dir.mkdirs()
        val name = key.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) }
        return File(dir, "$name.bin")
    }

    private fun readBlob(key: String): ByteArray? {
        val file = blobFile(key)
        return if (file.exists()) file.readBytes() else null
    }

    private fun writeBlob(key: String, bytes: ByteArray) {
        val target = blobFile(key)
        val temp = File(target.parentFile, target.name + ".tmp")
        temp.writeBytes(bytes)
        if (!temp.renameTo(target)) {
            temp.delete()
            throw IOException("Could not move the secret into place")
        }
    }

    /** Deletes the ciphertext and its key; true when neither is left. */
    private fun removeEntry(key: String): Boolean {
        val file = blobFile(key)
        val fileGone = !file.exists() || file.delete()
        val store = keyStore()
        val alias = keyAlias(key)
        if (store.containsAlias(alias)) {
            store.deleteEntry(alias)
        }
        return fileGone
    }

    // ---- Helpers ----

    // The exception class only, never its message: a failed parse of the store arguments could
    // echo the request (the secret) into logcat and the rejection.
    private inline fun guarded(invoke: Invoke, body: () -> Unit) {
        try {
            body()
        } catch (e: Exception) {
            reject(invoke, CODE_FAILED, "Keychain operation failed: ${e.javaClass.simpleName}")
        }
    }

    private fun reject(invoke: Invoke, code: String, message: String) {
        Log.w(TAG, "${invoke.command} rejected ($code): $message")
        invoke.reject(message, code)
    }
}
