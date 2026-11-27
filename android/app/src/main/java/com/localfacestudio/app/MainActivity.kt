package com.localfacestudio.app

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var pendingRequestId: String? = null

    private lateinit var pickMediaLauncher: ActivityResultLauncher<PickVisualMediaRequest>
    private lateinit var takePicturePreviewLauncher: ActivityResultLauncher<Void?>

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        pickMediaLauncher = registerForActivityResult(
            ActivityResultContracts.PickVisualMedia()
        ) { uri ->
            val reqId = pendingRequestId ?: return@registerForActivityResult
            pendingRequestId = null
            if (uri == null) {
                resolveNative(reqId, null)
                return@registerForActivityResult
            }
            handlePickedUri(reqId, uri)
        }

        takePicturePreviewLauncher = registerForActivityResult(
            ActivityResultContracts.TakePicturePreview()
        ) { bitmap ->
            val reqId = pendingRequestId ?: return@registerForActivityResult
            pendingRequestId = null
            if (bitmap == null) {
                resolveNative(reqId, null)
                return@registerForActivityResult
            }
            resolveBitmapPayload(reqId, bitmap, "camera-portrait.jpg")
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.cacheMode = WebSettings.LOAD_NO_CACHE
            settings.blockNetworkLoads = true

            val bridge = LocalFaceNativeBridge()
            addJavascriptInterface(bridge, "LocalFaceNative")
            addJavascriptInterface(bridge, "AndroidBridge")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    if (request.url.host == "appassets.androidplatform.net") {
                        return assetLoader.shouldInterceptRequest(request.url)
                    }
                    return WebResourceResponse("text/plain", "utf-8", null)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    return request.url.host != "appassets.androidplatform.net"
                }
            }
        }

        setContentView(webView)

        val localEntryUrl = Uri.Builder()
            .scheme("https")
            .authority("appassets.androidplatform.net")
            .appendPath("assets")
            .appendPath("www")
            .appendPath("index.html")
            .build()
            .toString()

        webView.loadUrl(localEntryUrl)
    }

    private fun handlePickedUri(requestId: String, uri: Uri) {
        try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val bmp = BitmapFactory.decodeStream(stream)
                if (bmp != null) {
                    resolveBitmapPayload(requestId, bmp, "library-photo.jpg")
                } else {
                    resolveNative(requestId, null)
                }
            } ?: resolveNative(requestId, null)
        } catch (e: Exception) {
            rejectNative(requestId, e.message ?: "Failed to read image")
        }
    }

    private fun resolveBitmapPayload(requestId: String, bitmap: Bitmap, name: String) {
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 92, out)
        val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        val json = JSONObject().apply {
            put("dataUrl", "data:image/jpeg;base64,$b64")
            put("width", bitmap.width)
            put("height", bitmap.height)
            put("name", name)
        }
        resolveNative(requestId, json)
    }

    private fun saveDataUrlToGallery(requestId: String, dataUrl: String, filename: String) {
        try {
            val base64Part = dataUrl.substringAfter(",", dataUrl)
            val bytes = Base64.decode(base64Part, Base64.DEFAULT)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, filename)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                    put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/LocalFaceStudio")
                }
                val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("Failed to create MediaStore entry")
                contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
            } else {
                val pictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
                val dir = File(pictures, "LocalFaceStudio").apply { mkdirs() }
                val outFile = File(dir, filename)
                FileOutputStream(outFile).use { it.write(bytes) }
                sendBroadcast(Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE, Uri.fromFile(outFile)))
            }

            val payload = JSONObject().apply {
                put("saved", true)
                put("platform", "android")
                put("message", "Saved to Pictures/LocalFaceStudio")
            }
            resolveNative(requestId, payload)
        } catch (e: Exception) {
            rejectNative(requestId, e.message ?: "Failed to save image")
        }
    }

    private fun resolveNative(requestId: String, payload: JSONObject?) {
        val jsonText = payload?.toString() ?: "null"
        val escapedId = JSONObject.quote(requestId)
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__localFaceResolve && window.__localFaceResolve($escapedId, $jsonText);",
                null
            )
        }
    }

    private fun rejectNative(requestId: String, message: String) {
        val escapedId = JSONObject.quote(requestId)
        val escapedMsg = JSONObject.quote(message)
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__localFaceReject && window.__localFaceReject($escapedId, $escapedMsg);",
                null
            )
        }
    }

    inner class LocalFaceNativeBridge {
        @JavascriptInterface
        fun pickPhoto(requestId: String) {
            runOnUiThread {
                pendingRequestId = requestId
                pickMediaLauncher.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                )
            }
        }

        @JavascriptInterface
        fun captureCamera(requestId: String) {
            runOnUiThread {
                pendingRequestId = requestId
                takePicturePreviewLauncher.launch(null)
            }
        }

        @JavascriptInterface
        fun saveImage(requestId: String, dataUrl: String, filename: String) {
            Thread {
                saveDataUrlToGallery(requestId, dataUrl, filename)
            }.start()
        }

        @JavascriptInterface
        fun detectFaceLandmarks(requestId: String, @Suppress("UNUSED_PARAMETER") dataUrl: String) {
            // Pure JS on-device face detector handles Android frames offline.
            resolveNative(requestId, null)
        }
    }
}
