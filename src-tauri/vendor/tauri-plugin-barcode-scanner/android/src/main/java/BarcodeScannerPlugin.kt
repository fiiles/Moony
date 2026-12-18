// Copyright 2019-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

package app.tauri.barcodescanner

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Context.MODE_PRIVATE
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.util.Size
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.result.ActivityResult
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import app.tauri.Logger
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.common.util.concurrent.ListenableFuture
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.Result
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.floor

private const val PERMISSION_ALIAS_CAMERA = "camera"
private const val PERMISSION_NAME = Manifest.permission.CAMERA

@InvokeArg
class ScanOptions {
    var formats: Array<String>? = null
    var windowed: Boolean = false
    var cameraDirection: String? = null
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.CAMERA], alias = "camera")
    ]
)
class BarcodeScannerPlugin(private val activity: Activity) : Plugin(activity),
    ImageAnalysis.Analyzer {
    private lateinit var webView: WebView
    private var previewView: PreviewView? = null
    private var cameraProviderFuture: ListenableFuture<ProcessCameraProvider>? = null
    private var cameraProvider: ProcessCameraProvider? = null
    private var graphicOverlay: GraphicOverlay? = null
    private var camera: Camera? = null
        set(value) {
            field = value
            activeCamera = value
        }
    private var vibrator: Vibrator? = null

    // MOONY PATCH: ZXing reads the frames, on its own thread (MOONY-PATCH.md). The reader belongs to
    // that thread; a new scan hands over its formats.
    private val decoder: ExecutorService = Executors.newSingleThreadExecutor()

    @Volatile
    private var decodeFormats: List<BarcodeFormat> = emptyList()

    // MOONY PATCH: each scan's number. A camera that starts, or a frame that is read, after its scan
    // ended does nothing: it can neither leave the camera on nor answer the next scan.
    @Volatile
    private var scanGeneration = 0
    private var inverted = false

    private var requestPermissionResponse: JSObject? = null
    private var windowed = false

    // declare a map constant for allowed barcode formats
    private val supportedFormats = supportedFormats()

    private var savedInvoke: Invoke? = null
    private var webViewBackground: Drawable? = null

    override fun load(webView: WebView) {
        super.load(webView)
        this.webView = webView
    }

    private fun supportedFormats(): Map<String, BarcodeFormat> = mapOf(
        "UPC_A" to BarcodeFormat.UPC_A,
        "UPC_E" to BarcodeFormat.UPC_E,
        "EAN_8" to BarcodeFormat.EAN_8,
        "EAN_13" to BarcodeFormat.EAN_13,
        "CODE_39" to BarcodeFormat.CODE_39,
        "CODE_93" to BarcodeFormat.CODE_93,
        "CODE_128" to BarcodeFormat.CODE_128,
        "CODABAR" to BarcodeFormat.CODABAR,
        "ITF" to BarcodeFormat.ITF,
        "AZTEC" to BarcodeFormat.AZTEC,
        "DATA_MATRIX" to BarcodeFormat.DATA_MATRIX,
        "PDF_417" to BarcodeFormat.PDF_417,
        "QR_CODE" to BarcodeFormat.QR_CODE
    )

    private fun hasCamera(): Boolean {
        return activity.packageManager
            .hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
    }

    private fun setupCamera(cameraDirection: String, windowed: Boolean) {
        activity
            .runOnUiThread {
                val generation = ++scanGeneration
                val previewView = PreviewView(activity)
                previewView.layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                this.previewView = previewView

                val graphicOverlay = GraphicOverlay(activity)
                graphicOverlay.layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                this.graphicOverlay = graphicOverlay

                val parent = webView.parent as ViewGroup
                parent.addView(previewView)
                parent.addView(graphicOverlay)

                this.windowed = windowed
                if (windowed) {
                    webView.bringToFront()
                    webViewBackground = webView.background
                    webView.setBackgroundColor(Color.TRANSPARENT)
                }

                val cameraProviderFuture = ProcessCameraProvider.getInstance(activity)
                cameraProviderFuture.addListener(
                    {
                        try {
                            val cameraProvider = cameraProviderFuture.get()
                            this.cameraProvider = cameraProvider
                            // Cancelled while the camera was starting: it is not switched on at all
                            if (generation != scanGeneration || savedInvoke == null) return@addListener
                            bindPreview(
                                cameraProvider,
                                if (cameraDirection == "front") CameraSelector.LENS_FACING_FRONT else CameraSelector.LENS_FACING_BACK
                            )
                        } catch (e: Exception) {
                            failScan("The camera is unavailable", e)
                        }
                    },
                    ContextCompat.getMainExecutor(activity)
                )
                this.cameraProviderFuture = cameraProviderFuture
            }
    }

    private fun bindPreview(cameraProvider: ProcessCameraProvider, cameraDirection: Int) {
        activity
            .runOnUiThread {
                val preview = Preview.Builder().build()
                val cameraSelector =
                    CameraSelector.Builder().requireLensFacing(cameraDirection).build()
                preview.setSurfaceProvider(previewView?.surfaceProvider)
                val imageAnalysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setTargetResolution(Size(1280, 720))
                    .build()
                imageAnalysis.setAnalyzer(decoder, this)

                try {
                    camera = cameraProvider.bindToLifecycle(
                        activity as LifecycleOwner,
                        cameraSelector,
                        preview,
                        imageAnalysis
                    )
                } catch (e: Exception) {
                    failScan("The camera could not be opened", e)
                }
            }
    }

    private fun dismantleCamera() {
        activity
            .runOnUiThread {
                // MOONY PATCH: the views go even when the camera never started
                cameraProvider?.unbindAll()
                val parent = webView.parent as ViewGroup
                previewView?.let { parent.removeView(it) }
                graphicOverlay?.let { parent.removeView(it) }
                camera = null
                previewView = null
                graphicOverlay = null
            }
    }

    /**
     * MOONY PATCH: a scan that can never read anything ends with an error. Upstream swallowed these
     * (and the missing camera in `scan`), and the promise was left pending. UI thread.
     */
    private fun failScan(message: String, cause: Exception) {
        Logger.error("$message: ${cause.javaClass.simpleName}")
        savedInvoke?.reject(message)
        destroy()
    }

    private fun getFormats(args: ScanOptions): List<BarcodeFormat> {
        val formats = ArrayList<BarcodeFormat>()
        for (format in args.formats ?: arrayOf()) {
            val targetedBarcodeFormat = supportedFormats[format]
            if (targetedBarcodeFormat != null) {
                formats.add(targetedBarcodeFormat)
            }
        }
        return formats
    }

    private fun prepare(direction: String, windowed: Boolean) {
        dismantleCamera()
        setupCamera(direction, windowed)
    }

    private fun destroy() {
        scanGeneration++
        dismantleCamera()
        savedInvoke = null
        if (windowed) {
            if (webViewBackground != null) {
                webView.background = webViewBackground
                webViewBackground = null
            } else {
                webView.setBackgroundColor(Color.WHITE)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun configureCamera(formats: List<BarcodeFormat>) {
        decodeFormats = formats
        activity
            .runOnUiThread {
                val vibrator =
                    activity.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                this.vibrator = vibrator
                if (previewView == null) {
                    throw Exception("Something went wrong configuring the BarcodeScanner")
                }
            }
    }

    /** One camera frame, on the decoder's thread; CameraX drops the frames that come meanwhile. */
    override fun analyze(image: ImageProxy) {
        val generation = scanGeneration
        val result = try {
            image.use { read(luminanceOf(it)) }
        } catch (e: Exception) {
            Logger.error("A camera frame could not be read: ${e.javaClass.simpleName}")
            null
        } ?: return
        activity.runOnUiThread {
            // The first code wins: a frame decoded after its scan ended answers nothing
            if (generation != scanGeneration) return@runOnUiThread
            val invoke = savedInvoke ?: return@runOnUiThread
            invoke.resolve(JSObject().apply {
                put("content", result.text)
                put("format", supportedFormats.entries.find { it.value == result.barcodeFormat }?.key)
                put("bounds", boundsOf(result))
            })
            destroy()
        }
    }

    /** The frame's brightness plane without its row padding. */
    private fun luminanceOf(image: ImageProxy): LuminanceSource {
        val plane = image.planes[0]
        val buffer = plane.buffer
        buffer.rewind()
        // Some devices leave out the last row's padding: the array keeps room for it
        val bytes = ByteArray(maxOf(buffer.remaining(), plane.rowStride * image.height))
        buffer.get(bytes, 0, buffer.remaining())
        return PlanarYUVLuminanceSource(
            bytes, plane.rowStride, image.height, 0, 0, image.width, image.height, false
        )
    }

    /** Every other frame is read inverted: a light code on a dark background. */
    private fun read(source: LuminanceSource): Result? {
        val bitmap = BinaryBitmap(HybridBinarizer(if (inverted) source.invert() else source))
        inverted = !inverted
        val hints = HashMap<DecodeHintType, Any>()
        hints[DecodeHintType.TRY_HARDER] = true
        decodeFormats.takeIf { it.isNotEmpty() }?.let { hints[DecodeHintType.POSSIBLE_FORMATS] = it }
        return try {
            MultiFormatReader().decode(bitmap, hints)
        } catch (_: ReaderException) {
            null
        }
    }

    /** The rectangle around the code's reference points, in the frame's own coordinates. */
    private fun boundsOf(result: Result): String? {
        val points = result.resultPoints?.filterNotNull().orEmpty()
        if (points.isEmpty()) return null
        return Rect(
            floor(points.minOf { it.x }).toInt(),
            floor(points.minOf { it.y }).toInt(),
            ceil(points.maxOf { it.x }).toInt(),
            ceil(points.maxOf { it.y }).toInt()
        ).flattenToString()
    }

    @Command
    fun vibrate(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator!!.vibrate(
                VibrationEffect.createOneShot(
                    50,
                    VibrationEffect.DEFAULT_AMPLITUDE
                )
            )
        }
        invoke.resolve()
    }

    @Command
    fun cancel(invoke: Invoke) {
        // Reject the pending scan before destroy() clears savedInvoke, otherwise the
        // scan() promise is never settled. Mirrors the iOS implementation.
        savedInvoke?.reject("cancelled")
        destroy()
        invoke.resolve()
    }

    @Command
    fun scan(invoke: Invoke) {
        val args = invoke.parseArgs(ScanOptions::class.java)

        savedInvoke = invoke
        if (hasCamera()) {
            if (getPermissionState("camera") != PermissionState.GRANTED) {
                throw Exception("No permission to use camera. Did you request it yet?")
            } else {
                webViewBackground = null
                prepare(args.cameraDirection ?: "back", args.windowed)
                configureCamera(getFormats(args))
            }
        } else {
            // MOONY PATCH: upstream left the promise pending
            savedInvoke = null
            invoke.reject("This device has no camera")
        }
    }

    @SuppressLint("ObsoleteSdkInt")
    @PermissionCallback
    fun cameraPermissionCallback(invoke: Invoke) {
        if (requestPermissionResponse == null) {
            return
        }

        val requestPermissionResponse = requestPermissionResponse!!

        val granted = getPermissionState(PERMISSION_ALIAS_CAMERA) === PermissionState.GRANTED

        if (granted) {
            requestPermissionResponse.put(PERMISSION_ALIAS_CAMERA, PermissionState.GRANTED)
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                requestPermissionResponse.put(PERMISSION_ALIAS_CAMERA, PermissionState.DENIED)
            } else {
                requestPermissionResponse.put(PERMISSION_ALIAS_CAMERA, PermissionState.GRANTED)
            }
        }

        invoke.resolve(requestPermissionResponse)
        this.requestPermissionResponse = null
    }

    @SuppressLint("ObsoleteSdkInt")
    @Command
    override fun requestPermissions(invoke: Invoke) {
        val requestPermissionResponse = JSObject()
        this.requestPermissionResponse = requestPermissionResponse
        if (getPermissionState(PERMISSION_ALIAS_CAMERA) === PermissionState.GRANTED) {
            requestPermissionResponse.put(PERMISSION_ALIAS_CAMERA, PermissionState.GRANTED)
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                requestPermissionForAlias(
                    PERMISSION_ALIAS_CAMERA,
                    invoke,
                    "cameraPermissionCallback"
                )
                return
            } else {
                requestPermissionResponse.put(PERMISSION_ALIAS_CAMERA, PermissionState.GRANTED)
            }
        }
        invoke.resolve(requestPermissionResponse)
    }

    @Command
    fun openAppSettings(invoke: Invoke) {
        val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", activity.packageName, null)
        )
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivityForResult(invoke, intent, "openSettingsResult")
    }

    @ActivityCallback
    private fun openSettingsResult(invoke: Invoke, result: ActivityResult) {
        invoke.resolve()
    }

    companion object {
        @Volatile
        private var activeCamera: Camera? = null

        /**
         * The camera bound by an active scan, or `null` when no scan is running.
         *
         * Looked up through reflection by the torch plugin (`app.tauri.torch`): while a scan holds the
         * camera, Android rejects `CameraManager.setTorchMode`, so the flash must be driven through
         * this camera's `CameraControl` instead. Keep the name and signature stable.
         */
        @JvmStatic
        fun getActiveCamera(): Camera? = activeCamera
    }
}
