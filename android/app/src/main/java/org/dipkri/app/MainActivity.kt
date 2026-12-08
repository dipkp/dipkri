package org.dipkri.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.util.Rational
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * dipkri Android shell.
 *
 * Loads the live web app and exposes window.dipkriAndroid through the native
 * bridge for Credential Manager Google Sign-In, fullscreen orientation control,
 * and cache cleanup.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var customViewContainer: FrameLayout
    private lateinit var webView: WebView
    private val googleSignInInFlight = AtomicBoolean(false)

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermissionRequest: PermissionRequest? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var jsFullscreenMode: Boolean = false
    private var pipAllowed: Boolean = false
    private var lastStayInRoomToastAt: Long = 0L

    // Wake Lock for background audio playback
    private var wakeLock: PowerManager.WakeLock? = null

    private val mediaPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val request = pendingPermissionRequest ?: return@registerForActivityResult
        pendingPermissionRequest = null

        val grantedResources = request.resources.filter { resource ->
            when (resource) {
                PermissionRequest.RESOURCE_VIDEO_CAPTURE ->
                    ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                PermissionRequest.RESOURCE_AUDIO_CAPTURE ->
                    ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                else -> false
            }
        }

        if (grantedResources.isNotEmpty()) {
            request.grant(grantedResources.toTypedArray())
        } else {
            request.deny()
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clipData = data.clipData
        if (clipData != null) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }

        callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        CookieManager.getInstance().setAcceptCookie(true)
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }
        webView = WebView(this)
        customViewContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        )
        rootContainer.addView(
            customViewContainer,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        )
        setContentView(rootContainer)
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            val imeBottom = if (imeVisible && isEffectivelyImmersive()) {
                insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            } else {
                0
            }
            view.setPadding(0, 0, 0, imeBottom)
            insets
        }
        // Ensure WebView receives safe-area insets for CSS env(safe-area-inset-*) variables
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            insets
        }
        syncSystemBarsForCurrentState()

        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            allowFileAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            val baseUa = userAgentString
                .replace("; wv", "")
                .replace(Regex("Version/\\d+\\.\\d+ "), "")
            userAgentString = if (baseUa.contains("dipkriNative")) baseUa else "$baseUa dipkriNative"
        }
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.isLongClickable = true

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                // Cancel any pending callback so WebView never gets wedged
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback

                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    val acceptTokens = fileChooserParams?.acceptTypes
                        ?.flatMap { it.split(",") }
                        ?.map { it.trim().lowercase() }
                        ?.filter { it.isNotEmpty() }
                        ?: emptyList()

                    val mappedMimes = linkedSetOf<String>()
                    var hasSubtitleExt = false
                    for (token in acceptTokens) {
                        if (token.contains("/")) {
                            mappedMimes.add(token)
                        } else if (token.startsWith(".")) {
                            val ext = token.removePrefix(".")
                            when (ext) {
                                "srt" -> {
                                    hasSubtitleExt = true
                                    mappedMimes.add("application/x-subrip")
                                    mappedMimes.add("text/plain")
                                }
                                "vtt" -> {
                                    hasSubtitleExt = true
                                    mappedMimes.add("text/vtt")
                                    mappedMimes.add("text/plain")
                                }
                                "ass", "ssa" -> {
                                    hasSubtitleExt = true
                                    mappedMimes.add("text/plain")
                                }
                                "mkv" -> mappedMimes.add("video/x-matroska")
                                "mp4", "m4v" -> mappedMimes.add("video/mp4")
                                "webm" -> mappedMimes.add("video/webm")
                                "avi" -> mappedMimes.add("video/x-msvideo")
                                "mov" -> mappedMimes.add("video/quicktime")
                                "mp3" -> mappedMimes.add("audio/mpeg")
                                "aac" -> mappedMimes.add("audio/aac")
                                "flac" -> mappedMimes.add("audio/flac")
                                "wav" -> mappedMimes.add("audio/wav")
                                "ogg" -> mappedMimes.add("audio/ogg")
                                "m4a" -> mappedMimes.add("audio/mp4")
                                else -> {
                                    MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)?.let {
                                        mappedMimes.add(it)
                                    }
                                }
                            }
                        }
                    }

                    // Keep */* when subtitles are requested so Android Downloads/Files providers allow .srt/.vtt.
                    if (!hasSubtitleExt) {
                        val mimeList = mappedMimes.toList()
                        if (mimeList.size == 1) {
                            type = mimeList[0]
                        } else if (mimeList.size > 1) {
                            putExtra(Intent.EXTRA_MIME_TYPES, mimeList.toTypedArray())
                        }
                    }
                    if (fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                }

                return try {
                    val chooser = Intent.createChooser(intent, "Select File")
                    fileChooserLauncher.launch(chooser)
                    true
                } catch (e: Throwable) {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                runOnUiThread {
                    val origin = request.origin
                    val isAppOrigin = origin != null &&
                        origin.scheme.equals("https", ignoreCase = true) &&
                        isAppHost(origin.host) &&
                        (origin.port == -1 || origin.port == 443)
                    if (!isAppOrigin) {
                        request.deny()
                        return@runOnUiThread
                    }
                    val supportedResources = request.resources.filter { resource ->
                        resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE ||
                            resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE
                    }
                    if (supportedResources.isEmpty()) {
                        request.deny()
                        return@runOnUiThread
                    }

                    val needed = mutableListOf<String>()
                    if (
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE in supportedResources &&
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
                    ) {
                        needed.add(Manifest.permission.CAMERA)
                    }
                    if (
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE in supportedResources &&
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
                    ) {
                        needed.add(Manifest.permission.RECORD_AUDIO)
                    }

                    if (needed.isEmpty()) {
                        request.grant(supportedResources.toTypedArray())
                    } else {
                        pendingPermissionRequest?.deny()
                        pendingPermissionRequest = request
                        mediaPermissionLauncher.launch(needed.toTypedArray())
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest?) {
                if (pendingPermissionRequest == request) {
                    pendingPermissionRequest = null
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) {
                    callback?.onCustomViewHidden()
                    return
                }
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                runOnUiThread {
                    customView = view
                    customViewCallback = callback
                    customViewContainer.removeAllViews()
                    customViewContainer.addView(
                        view,
                        FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                    )
                    customViewContainer.visibility = View.VISIBLE
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    applySystemUiAndCutout(true)
                }
            }

            override fun onHideCustomView() {
                runOnUiThread {
                    hideCustomViewInternal()
                }
            }

            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""
                if (isAppOrigin(uri)) {
                    return false
                }
                if (request?.isForMainFrame != true) {
                    return !(scheme == "http" || scheme == "https")
                }
                if (scheme == "http" || scheme == "https") {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW, uri)
                        view?.context?.startActivity(intent)
                    } catch (e: Throwable) {
                        android.util.Log.w("DipkriMain", "External URL open failed", e)
                    }
                }
                return true
            }
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(
                webView,
                "dipkriAndroidChannel",
                setOf("https://$APP_HOST", "https://$APP_HOST_LEGACY")
            ) { _, message, sourceOrigin, isMainFrame, _ ->
                if (!isMainFrame ||
                    !sourceOrigin.scheme.equals("https", ignoreCase = true) ||
                    !isAppHost(sourceOrigin.host) ||
                    (sourceOrigin.port != -1 && sourceOrigin.port != 443)
                ) {
                    return@addWebMessageListener
                }
                val raw = message.data ?: return@addWebMessageListener
                val payload = try {
                    JSONObject(raw)
                } catch (_: Throwable) {
                    return@addWebMessageListener
                }
                val action = payload.optString("action", "")
                when (action) {
                    "startNativeGoogleSignIn" -> runOnUiThread {
                        if (!isTrustedOrigin()) {
                            deliverGoogleError("Untrusted origin cannot initiate Google Sign-In.")
                            return@runOnUiThread
                        }
                        launchNativeGoogleSignIn()
                    }
                    "clearCache" -> runOnUiThread {
                        if (!isTrustedOrigin()) return@runOnUiThread
                        if (::webView.isInitialized && !isFinishing && !isDestroyed) {
                            webView.clearCache(true)
                        }
                    }
                    "setPipAllowed" -> runOnUiThread {
                        if (!isTrustedOrigin()) return@runOnUiThread
                        val allowed = payload.optBoolean("allowed", false)
                        pipAllowed = allowed
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                            packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
                        ) {
                            buildPipParams(allowed)?.let { params ->
                                try {
                                    setPictureInPictureParams(params)
                                } catch (_: Throwable) { }
                            }
                        }
                    }
                    "enterPictureInPicture" -> runOnUiThread {
                        if (!isTrustedOrigin()) return@runOnUiThread
                        val supported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                            packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
                        if (supported) {
                            enterPictureInPictureInternal()
                        }
                    }
                    "setFullscreenOrientation" -> runOnUiThread {
                        if (!isTrustedOrigin()) return@runOnUiThread
                        val fullscreen = payload.optBoolean("fullscreen", false)
                        jsFullscreenMode = fullscreen
                        if (fullscreen) {
                            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE
                            applySystemUiAndCutout(true)
                        } else {
                            if (customView != null) {
                                hideCustomViewInternal()
                            } else {
                                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                                syncSystemBarsForCurrentState()
                            }
                            webView.post {
                                ViewCompat.requestApplyInsets(webView)
                            }
                        }
                    }
                    "setVideoPlaying" -> runOnUiThread {
                        if (!isTrustedOrigin()) return@runOnUiThread
                        if (payload.optBoolean("playing", false)) {
                            acquireWakeLock()
                        } else {
                            releaseWakeLock()
                        }
                    }
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customView != null) {
                    jsFullscreenMode = false
                    hideCustomViewInternal()
                    webView.evaluateJavascript(
                        "try { window.dispatchEvent(new CustomEvent('dipkri-exit-fullscreen')); } catch(e) {}",
                        null
                    )
                    return
                }
                if (jsFullscreenMode) {
                    jsFullscreenMode = false
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    syncSystemBarsForCurrentState()
                    webView.evaluateJavascript(
                        "try { window.dispatchEvent(new CustomEvent('dipkri-exit-fullscreen')); } catch(e) {}",
                        null
                    )
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ try { if (typeof window.onNativeBackPressed === 'function' && window.onNativeBackPressed()) return 'handled'; return window.__dipkriHandleBack ? window.__dipkriHandleBack() : 'no-room'; } catch(e) { return 'no-room'; } })()"
                ) { raw ->
                    if (isFinishing || isDestroyed) return@evaluateJavascript
                    val res = raw?.trim()?.trim('"') ?: "no-room"
                    when (res) {
                        "handled" -> Unit
                        "stay-in-room" -> {
                            val now = System.currentTimeMillis()
                            if (now - lastStayInRoomToastAt < 2500L) {
                                webView.loadUrl("https://$APP_HOST/?home=1")
                            } else {
                                lastStayInRoomToastAt = now
                                android.widget.Toast.makeText(
                                    this@MainActivity,
                                    "Press Back again to leave room",
                                    android.widget.Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                        else -> {
                            if (webView.canGoBack()) {
                                webView.goBack()
                            } else {
                                isEnabled = false
                                onBackPressedDispatcher.onBackPressed()
                                isEnabled = true
                            }
                        }
                    }
                }
            }
        })

        // Server-side streaming mode: local Android torrent engine disabled.
        webView.loadUrl(resolveLaunchUrl(intent))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val deepLinkUrl = resolveDeepLinkOnly(intent)
        if (deepLinkUrl != null && ::webView.isInitialized && !isFinishing && !isDestroyed) {
            webView.loadUrl(deepLinkUrl)
        }
    }

    private fun resolveDeepLinkOnly(incomingIntent: Intent?): String? {
        if (incomingIntent?.action != Intent.ACTION_VIEW) return null
        val uri = incomingIntent.data ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (!isAppHost(uri.host)) return null
        return uri.toString()
    }

    private fun resolveLaunchUrl(incomingIntent: Intent?): String {
        return resolveDeepLinkOnly(incomingIntent) ?: APP_URL
    }

    private fun isEffectivelyImmersive(): Boolean {
        val isPhysLand = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        // Only immersive when explicitly fullscreen, showing custom view (native fullscreen),
        // or in landscape AND video is actually playing
        return jsFullscreenMode || customView != null || (isPhysLand && isVideoPlaying())
    }

    private fun isVideoPlaying(): Boolean {
        return pipAllowed
    }

    private fun syncSystemBarsForCurrentState() {
        applySystemUiAndCutout(isEffectivelyImmersive())
    }

    /**
     * Draw edge-to-edge behind the camera cutout / punch-hole and completely
     * hide notification & navigation bars whenever in fullscreen or landscape.
     */
    private fun applySystemUiAndCutout(immersive: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val lp = window.attributes
            lp.layoutInDisplayCutoutMode =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            window.attributes = lp
        }

        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (immersive) {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
            if (::webView.isInitialized) webView.keepScreenOn = true
        } else {
            WindowCompat.setDecorFitsSystemWindows(window, true)
            window.statusBarColor = 0xFF09090B.toInt()
            window.navigationBarColor = 0xFF09090B.toInt()
            controller.show(WindowInsetsCompat.Type.systemBars())
            if (::webView.isInitialized) webView.keepScreenOn = false
        }
    }

    private fun hideCustomViewInternal() {
        val view = customView ?: return
        customViewContainer.removeView(view)
        customViewContainer.visibility = View.GONE
        customView = null
        val cb = customViewCallback
        customViewCallback = null
        cb?.onCustomViewHidden()
        if (!jsFullscreenMode) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        syncSystemBarsForCurrentState()
    }

    override fun onDestroy() {
        // Release the wake lock first: a leaked PARTIAL_WAKE_LOCK keeps the CPU
        // awake after the activity is gone.
        releaseWakeLock()
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        pendingPermissionRequest?.deny()
        pendingPermissionRequest = null
        try {
            customViewCallback?.onCustomViewHidden()
        } catch (_: Throwable) {}
        customViewCallback = null
        customView = null
        if (::customViewContainer.isInitialized) {
            customViewContainer.removeAllViews()
        }
        if (::rootContainer.isInitialized) {
            ViewCompat.setOnApplyWindowInsetsListener(rootContainer, null)
        }

        if (::webView.isInitialized) {
            webView.removeCallbacks(reapplyInsetsRunnable)
            webView.stopLoading()
            webView.webChromeClient = null
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.removeWebMessageListener(webView, "dipkriAndroidChannel")
            }
            if (::rootContainer.isInitialized) {
                rootContainer.removeView(webView)
            }
            webView.removeAllViews()
            webView.destroy()
        }
        super.onDestroy()
    }

    private val reapplyInsetsRunnable = Runnable {
        if (::webView.isInitialized && !isFinishing && !isDestroyed) {
            ViewCompat.requestApplyInsets(webView)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        syncSystemBarsForCurrentState()
        // Force WebView to re-apply safe-area insets for CSS env(safe-area-inset-*)
        // after orientation change
        webView.post(reapplyInsetsRunnable)
        webView.removeCallbacks(reapplyInsetsRunnable)
        webView.postDelayed(reapplyInsetsRunnable, 250)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            syncSystemBarsForCurrentState()
        }
    }

    override fun onResume() {
        super.onResume()
        syncSystemBarsForCurrentState()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && pipAllowed && !isInPictureInPictureMode) {
            enterPictureInPictureInternal()
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (::webView.isInitialized && !isFinishing && !isDestroyed) {
            webView.evaluateJavascript(
                "window.onNativePipChanged && window.onNativePipChanged($isInPictureInPictureMode)",
                null
            )
        }
        if (!isInPictureInPictureMode) {
            if (jsFullscreenMode) {
                jsFullscreenMode = false
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            syncSystemBarsForCurrentState()
        }
    }

    private fun buildPipParams(autoEnter: Boolean): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(autoEnter)
        }
        return builder.build()
    }

    private fun enterPictureInPictureInternal(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return false
        if (isFinishing || isDestroyed) return false
        val params = buildPipParams(pipAllowed) ?: return false
        return try {
            enterPictureInPictureMode(params)
        } catch (_: Throwable) {
            false
        }
    }

    private fun deliverGoogleToken(idToken: String) {
        runOnUiThread {
            if (::webView.isInitialized && !isFinishing && !isDestroyed) {
                webView.evaluateJavascript(
                    "window.onNativeGoogleToken(${JSONObject.quote(idToken)})",
                    null
                )
            }
        }
    }

    private fun deliverGoogleError(msg: String) {
        runOnUiThread {
            if (::webView.isInitialized && !isFinishing && !isDestroyed) {
                webView.evaluateJavascript(
                    "window.onNativeGoogleError(${JSONObject.quote(msg)})",
                    null
                )
            }
        }
    }

    private fun launchNativeGoogleSignIn() {
        if (!googleSignInInFlight.compareAndSet(false, true)) {
            deliverGoogleError("Sign-in already in progress.")
            return
        }

        lifecycleScope.launch {
            try {
                val serverClientId = getString(R.string.default_web_client_id).trim()
                if (serverClientId.isEmpty()) {
                    deliverGoogleError("Google Sign-In is not configured.")
                    return@launch
                }

                val googleIdOption = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(serverClientId)
                    .setAutoSelectEnabled(false)
                    .build()

                val request = GetCredentialRequest.Builder()
                    .addCredentialOption(googleIdOption)
                    .build()

                val credentialManager = CredentialManager.create(this@MainActivity)
                val result = credentialManager.getCredential(
                    context = this@MainActivity,
                    request = request,
                )

                val credential = result.credential
                if (credential is CustomCredential &&
                    credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    val googleIdTokenCredential = GoogleIdTokenCredential.createFrom(credential.data)
                    val idToken = googleIdTokenCredential.idToken
                    if (idToken.isNotBlank()) {
                        deliverGoogleToken(idToken)
                    } else {
                        deliverGoogleError("Google Sign-In returned an empty ID token.")
                    }
                } else {
                    deliverGoogleError("Unexpected credential type received from Google Sign-In.")
                }
            } catch (_: GetCredentialCancellationException) {
                deliverGoogleError("Google Sign-In was cancelled.")
            } catch (_: NoCredentialException) {
                deliverGoogleError("No Google account available for sign-in on this device.")
            } catch (e: GetCredentialException) {
                deliverGoogleError(e.errorMessage?.toString() ?: e.message ?: "Google Sign-In failed.")
            } catch (_: GoogleIdTokenParsingException) {
                deliverGoogleError("Received an invalid Google ID token.")
            } catch (e: Throwable) {
                deliverGoogleError(e.message ?: "Google Sign-In failed.")
            } finally {
                googleSignInInFlight.set(false)
            }
        }
    }

    private fun isAppOrigin(uri: Uri?): Boolean {
        if (uri == null) return false
        return uri.scheme.equals("https", ignoreCase = true) &&
            isAppHost(uri.host) &&
            (uri.port == -1 || uri.port == 443)
    }

    /** Current and legacy host are both trusted, so old shared links keep working. */
    private fun isAppHost(host: String?): Boolean {
        if (host == null) return false
        return host.equals(APP_HOST, ignoreCase = true) ||
            host.equals(APP_HOST_LEGACY, ignoreCase = true)
    }

    /** Only allow native bridge calls when the WebView is displaying APP_ORIGIN. */
    private fun isTrustedOrigin(): Boolean {
        if (!::webView.isInitialized) return false
        val currentUrl = webView.url ?: return false
        return isAppOrigin(Uri.parse(currentUrl))
    }

    companion object {
        const val APP_URL = "https://bluemoon.duckdns.org"
        const val APP_ORIGIN = "https://bluemoon.duckdns.org"
        const val APP_HOST = "bluemoon.duckdns.org"
        const val APP_HOST_LEGACY = "dipkri.duckdns.org"
    }

    private fun acquireWakeLock() {
        try {
            val existing = wakeLock
            if (existing != null && existing.isHeld) return
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            val lock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dipkri:background-audio")
            // Safety net: never hold the lock for more than 4 hours, even if the
            // JS side never sends setVideoPlaying(false).
            lock.acquire(4 * 60 * 60 * 1000L)
            wakeLock = lock
        } catch (e: Throwable) {
            android.util.Log.w("DipkriMain", "acquireWakeLock failed", e)
        }
    }

    private fun releaseWakeLock() {
        val lock = wakeLock ?: return
        wakeLock = null
        try {
            if (lock.isHeld) lock.release()
        } catch (e: Throwable) {
            android.util.Log.w("DipkriMain", "releaseWakeLock failed", e)
        }
    }
}
