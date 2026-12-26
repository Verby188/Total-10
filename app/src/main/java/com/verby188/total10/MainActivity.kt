package com.verby188.total10

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.webkit.*
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.interstitial.InterstitialAd
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.google.android.gms.ads.OnUserEarnedRewardListener
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import com.google.firebase.messaging.FirebaseMessaging
import com.google.android.play.core.review.ReviewManagerFactory

/** Interface exposée au JS pour déclencher le redémarrage après mise à jour. */
class AndroidBridge(private val activity: MainActivity) {
    @android.webkit.JavascriptInterface
    fun completeUpdate() {
        activity.runOnUiThread {
            activity.appUpdateManager.completeUpdate()
        }
    }

    @android.webkit.JavascriptInterface
    fun requestReview() {
        activity.runOnUiThread {
            activity.showInAppReview()
        }
    }

    @android.webkit.JavascriptInterface
    fun showInterstitial() {
        activity.runOnUiThread {
            activity.showInterstitialAd()
        }
    }

    @android.webkit.JavascriptInterface
    fun showRewarded() {
        activity.runOnUiThread {
            activity.showRewardedAd()
        }
    }

    /** Ouvre la feuille de partage Android (code de la salle en ligne). */
    @android.webkit.JavascriptInterface
    fun shareText(text: String) {
        activity.runOnUiThread {
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
            activity.startActivity(Intent.createChooser(send, null))
        }
    }

    /** Ouvre une page web dans le navigateur (politique de confidentialité). */
    @android.webkit.JavascriptInterface
    fun openUrl(url: String) {
        if (!url.startsWith("https://")) return
        activity.runOnUiThread { activity.tryStart(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    /** Vrai si l'utilisateur doit pouvoir revoir son choix publicitaire (Europe, Royaume-Uni…). */
    @android.webkit.JavascriptInterface
    fun privacyOptionsRequired(): Boolean = activity.privacyOptionsRequired()

    @android.webkit.JavascriptInterface
    fun openPrivacyOptions() {
        activity.runOnUiThread { activity.showPrivacyOptions() }
    }

    @android.webkit.JavascriptInterface
    fun notificationsEnabled(): Boolean = NotificationManagerCompat.from(activity).areNotificationsEnabled()

    @android.webkit.JavascriptInterface
    fun openNotificationSettings() {
        activity.runOnUiThread { activity.openNotificationSettings() }
    }
}

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var adView: AdView
    private lateinit var consentInformation: ConsentInformation
    private val isMobileAdsInitializeCalled = AtomicBoolean(false)
    private var interstitialAd: InterstitialAd? = null
    // TODO : créer l'unité "Interstitiel fin de partie" dans la console AdMob (nouvelle appli Total 10)
    // puis remplacer l'ID de TEST ci-dessous par l'ID LIVE.
    // ID de TEST Google (à garder tant que l'unité live n'existe pas) :
    private val interstitialAdUnitId = "ca-app-pub-3940256099942544/1033173712"
    private var rewardedAd: RewardedAd? = null
    // TODO : créer l'unité "Annuler un coup" (ou équivalent Total 10, ex. "revoir sa défausse")
    // dans la console AdMob, puis basculer sur l'ID LIVE.
    // ID de TEST Google (à garder tant que l'unité live n'existe pas) :
    private val rewardedAdUnitId = "ca-app-pub-3940256099942544/5224354917"
    private var pendingCode: String? = null
    private var pendingNotifData: String? = null
    // Vrai une fois index.html chargé : avant, un appel JS serait perdu (webView.url est
    // déjà renseigné pendant le chargement, il ne suffit pas à le savoir).
    private var pageReady = false

    // ── In-App Updates ──
    val appUpdateManager by lazy { AppUpdateManagerFactory.create(this) }
    private val UPDATE_REQUEST_CODE = 1234

    private val installStateListener = InstallStateUpdatedListener { state ->
        if (state.installStatus() == InstallStatus.DOWNLOADED) {
            // Mise à jour téléchargée : notifier le JS pour afficher une bannière
            webView.post {
                webView.evaluateJavascript(
                    "if(typeof onUpdateReady==='function')onUpdateReady();", null
                )
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        MyFirebaseMessagingService.createChannel(this) // utilisé aussi quand l'appli est fermée

        window.setFlags(
            WindowManager.LayoutParams.FLAG_FULLSCREEN,
            WindowManager.LayoutParams.FLAG_FULLSCREEN
        )
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        )

        // L'init du SDK Mobile Ads + le préchargement des pubs sont désormais
        // déclenchés APRÈS le recueil du consentement RGPD (voir setupConsentAndAds()).

        // ── Extraire le code d'invitation AVANT de charger la WebView (pattern 5 Rois/U9) ──
        val notifType = intent?.getStringExtra("type")
        if (notifType == "gameInvite") {
            val code = intent?.getStringExtra("code") ?: ""
            if (code.isNotEmpty()) pendingCode = code
        }

        // Demander la permission notifications (Android 13+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(
                    arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1001
                )
            }
        }

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
            )
        }

        adView = AdView(this).apply {
            // TODO : remplacer par l'unité "Bannière" créée pour Total 10 dans AdMob.
            adUnitId = "ca-app-pub-3940256099942544/9214589741"
            // Bannière adaptive — s'ajuste à la largeur de l'écran
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            windowManager.defaultDisplay.getMetrics(metrics)
            val adWidth = (metrics.widthPixels / metrics.density).toInt()
            setAdSize(AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(this@MainActivity, adWidth))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            // La bannière ne prend sa taille RÉELLE qu'une fois chargée (asynchrone) — sans
            // ce forçage, le WebView (poids=1 dans le LinearLayout) peut avoir déjà rendu sa
            // page en supposant plus de hauteur disponible, et le bas du contenu (boutons
            // d'action) se retrouve alors caché derrière la bannière une fois celle-ci affichée.
            adListener = object : AdListener() {
                override fun onAdLoaded() {
                    layout.requestLayout()
                    webView.requestLayout()
                    webView.invalidate()
                }
            }
        }

        layout.addView(webView)
        layout.addView(adView)
        setContentView(layout)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccessFromFileURLs = true
            allowUniversalAccessFromFileURLs = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            setSupportZoom(false)
            displayZoomControls = false
            builtInZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
        }

        webView.addJavascriptInterface(AndroidBridge(this), "Android")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                request.grant(request.resources)
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                return when {
                    url.startsWith("sms:") || url.startsWith("smsto:") -> {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        true
                    }
                    url.startsWith("tel:") -> {
                        startActivity(Intent(Intent.ACTION_DIAL, Uri.parse(url)))
                        true
                    }
                    url.startsWith("mailto:") -> {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        true
                    }
                    // Liens externes non-web (Discord, Play Store, etc.) :
                    // http/https restent dans la WebView ; tout le reste
                    // (market://, discord://, intent://, etc.) est confié au
                    // système Android, qui ouvre l'app appropriée.
                    !url.startsWith("http://") && !url.startsWith("https://") -> {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        } catch (e: Exception) {
                            // Aucune app pour ce lien : on ignore proprement
                            // plutôt que de laisser la WebView planter.
                        }
                        true
                    }
                    else -> false
                }
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                pageReady = true
                // Injecter le FCM token
                getFcmTokenAndInject()
                // Injecter le code deep link si en attente
                pendingCode?.let { code ->
                    injectCode(code)
                    pendingCode = null
                }
                // Injecter les données de notification si en attente
                pendingNotifData?.let { data ->
                    injectNotification(data)
                    pendingNotifData = null
                }
            }
        }

        // Charger la page — code passé via hash si cold start depuis notification
        val startUrl = if (pendingCode != null) {
            val code = pendingCode!!
            pendingCode = null
            "file:///android_asset/index.html#invite=$code"
        } else {
            "file:///android_asset/index.html"
        }
        webView.loadUrl(startUrl)

        // Bouton/geste Retour : la page décide (fermer une fenêtre, revenir au menu…).
        // onBackPressed() n'est plus appelé par Android 16 quand targetSdk vaut 36.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "typeof onAndroidBack==='function' && onAndroidBack()"
                ) { handled -> if (handled != "true") moveTaskToBack(true) }
            }
        })

        handleIntent(intent)
        checkForUpdate()

        // ── Consentement RGPD (UMP) → puis init pubs/médiation ──
        setupConsentAndAds()
    }

    // ── Consentement RGPD (UMP) + initialisation des pubs ──
    // Recueille le consentement AVANT d'initialiser le SDK Mobile Ads.
    // Sans ça, les réseaux de médiation (Meta, AppLovin, Pangle…) ne diffusent pas en UE.
    private fun setupConsentAndAds() {
        val params = ConsentRequestParameters.Builder().build()
        // ── Pour TESTER le formulaire en debug, dé-commenter le bloc ci-dessous
        //    (remplace TEST_DEVICE_HASH par le hash affiché dans le logcat au 1er lancement) :
        // val debugSettings = com.google.android.ump.ConsentDebugSettings.Builder(this)
        //     .setDebugGeography(com.google.android.ump.ConsentDebugSettings.DebugGeography.DEBUG_GEOGRAPHY_EEA)
        //     .addTestDeviceHashedId("TEST_DEVICE_HASH")
        //     .build()
        // val params = ConsentRequestParameters.Builder().setConsentDebugSettings(debugSettings).build()

        consentInformation = UserMessagingPlatform.getConsentInformation(this)
        consentInformation.requestConsentInfoUpdate(
            this,
            params,
            {
                // Infos de consentement à jour → afficher le formulaire si nécessaire
                UserMessagingPlatform.loadAndShowConsentFormIfRequired(this) { formError ->
                    if (formError != null) {
                        Log.w("UMP", "Formulaire consentement: ${formError.errorCode} - ${formError.message}")
                    }
                    if (consentInformation.canRequestAds()) {
                        initializeMobileAdsSdk()
                    }
                }
            },
            { requestError ->
                Log.w("UMP", "MAJ consentement échouée: ${requestError.errorCode} - ${requestError.message}")
                // Échec réseau : on tente quand même si un consentement antérieur autorise les pubs
                if (consentInformation.canRequestAds()) {
                    initializeMobileAdsSdk()
                }
            }
        )

        // Cas où le consentement a déjà été recueilli lors d'une session précédente
        if (consentInformation.canRequestAds()) {
            initializeMobileAdsSdk()
        }
    }

    private fun initializeMobileAdsSdk() {
        // Garde anti double-init (le chemin synchrone et le callback peuvent tous deux appeler)
        if (isMobileAdsInitializeCalled.getAndSet(true)) return
        MobileAds.initialize(this) {
            // SDK + adaptateurs de médiation initialisés → on charge les pubs
            runOnUiThread {
                adView.loadAd(AdRequest.Builder().build())   // bannière
                loadInterstitial()                            // interstitiel fin de partie
                loadRewarded()                                // pub récompensée (annulation)
            }
        }
    }

    fun privacyOptionsRequired(): Boolean =
        ::consentInformation.isInitialized && consentInformation.privacyOptionsRequirementStatus ==
            ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED

    /** Lance une activité externe, sans planter si aucune application ne sait l'ouvrir. */
    fun tryStart(intent: Intent) {
        try {
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Log.w("INTENT", "Aucune application pour ${intent.action}")
        }
    }

    fun openNotificationSettings() {
        tryStart(
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
            }
        )
    }

    /** Réglages → Confidentialité : permet à l'utilisateur de revoir son choix publicitaire. */
    fun showPrivacyOptions() {
        UserMessagingPlatform.showPrivacyOptionsForm(this) { formError ->
            if (formError != null) {
                Log.w("UMP", "Options confidentialité: ${formError.errorCode} - ${formError.message}")
            }
        }
    }

    // ── In-App Updates ──
    private fun checkForUpdate() {
        appUpdateManager.registerListener(installStateListener)
        appUpdateManager.appUpdateInfo.addOnSuccessListener { info ->
            if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
                && info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)
            ) {
                appUpdateManager.startUpdateFlowForResult(
                    info,
                    this,
                    AppUpdateOptions.newBuilder(AppUpdateType.FLEXIBLE).build(),
                    UPDATE_REQUEST_CODE
                )
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == UPDATE_REQUEST_CODE && resultCode != Activity.RESULT_OK) {
            // L'utilisateur a refusé ou annulé — on réessaiera au prochain lancement
        }
    }

    private fun getFcmTokenAndInject() {
        FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
            if (task.isSuccessful) {
                val token = task.result
                webView.post {
                    webView.evaluateJavascript("if(typeof onFcmToken==='function')onFcmToken('$token');", null)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return

        val notifType = intent.getStringExtra("type")
        if (notifType != null) {
            val code = intent.getStringExtra("code") ?: ""
            val from = intent.getStringExtra("senderName") ?: intent.getStringExtra("from") ?: ""

            if (notifType == "gameInvite" && code.isNotEmpty()) {
                // App en avant-plan (warm start) → injecter directement
                // App fermée (cold start) → pendingCode déjà consommé dans loadUrl
                if (pageReady) {
                    injectCode(code)
                }
                return
            }

            // Autres types de notifications (friendRequest, etc.)
            val data = JSONObject(mapOf("type" to notifType, "code" to code, "from" to from)).toString()
            if (pageReady) {
                injectNotification(data)
            } else {
                pendingNotifData = data
            }
            return
        }

        // Deep link total10://join/CODE
        val uri = intent.data ?: return
        val code = extractCode(uri) ?: return
        if (pageReady) {
            injectCode(code)
        } else {
            pendingCode = code
        }
    }

    private fun extractCode(uri: Uri): String? {
        if (uri.scheme == "total10" && uri.host == "join") {
            val path = uri.pathSegments.firstOrNull()
            if (path?.length == 6) return path.uppercase()
        }
        if (uri.scheme == "https") {
            val code = uri.getQueryParameter("code")
            if (code?.length == 6) return code.uppercase()
        }
        return null
    }

    private fun injectCode(code: String) {
        if (!code.matches(Regex("[A-Za-z0-9]{6}"))) return // vient d'un intent externe : jamais injecté tel quel
        webView.post {
            webView.evaluateJavascript(
                "if(typeof onDeepLinkCode==='function')onDeepLinkCode('$code');",
                null
            )
        }
    }

    private fun injectNotification(data: String) {
        webView.post {
            webView.evaluateJavascript(
                "if(typeof onFcmMessage==='function')onFcmMessage(${JSONObject.quote(data)});",
                null
            )
        }
    }

    // Appelé par le service FCM quand notification reçue en foreground
    fun showInAppReview() {
        val reviewManager = ReviewManagerFactory.create(this)
        reviewManager.requestReviewFlow().addOnCompleteListener { request ->
            if (request.isSuccessful) {
                reviewManager.launchReviewFlow(this, request.result)
            }
        }
    }

    // ── Interstitiel de fin de partie ──
    fun loadInterstitial() {
        Log.d("INTER", "loadInterstitial() appelé")
        InterstitialAd.load(
            this,
            interstitialAdUnitId,
            AdRequest.Builder().build(),
            object : InterstitialAdLoadCallback() {
                override fun onAdLoaded(ad: InterstitialAd) {
                    interstitialAd = ad
                    Log.d("INTER", "chargé OK")
                    ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                        override fun onAdDismissedFullScreenContent() {
                            // Pub fermée : on précharge la suivante pour la prochaine partie.
                            interstitialAd = null
                            loadInterstitial()
                        }
                        override fun onAdFailedToShowFullScreenContent(e: AdError) {
                            Log.e("INTER", "échec affichage : ${e.code} ${e.message}")
                            interstitialAd = null
                            loadInterstitial()
                        }
                    }
                }
                override fun onAdFailedToLoad(error: LoadAdError) {
                    // Pas de remplissage / erreur : on retentera au prochain appel.
                    interstitialAd = null
                    Log.e("INTER", "échec chargement : ${error.code} ${error.message}")
                }
            }
        )
    }

    /** Appelé depuis le JS (saveGameHistory) à la fin d'une partie. */
    fun showInterstitialAd() {
        Log.d("INTER", "showInterstitialAd() appelé — pub prête ? ${interstitialAd != null}")
        val ad = interstitialAd
        if (ad != null) {
            ad.show(this)
        } else {
            // Pas encore prêt : on relance un chargement pour la prochaine fin de partie.
            loadInterstitial()
        }
    }

    // ── Pub récompensée : annulation de coup ──
    fun loadRewarded() {
        Log.d("REWARD", "loadRewarded() appelé")
        RewardedAd.load(
            this,
            rewardedAdUnitId,
            AdRequest.Builder().build(),
            object : RewardedAdLoadCallback() {
                override fun onAdLoaded(ad: RewardedAd) {
                    rewardedAd = ad
                    Log.d("REWARD", "chargé OK")
                    ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                        override fun onAdDismissedFullScreenContent() {
                            // Pub fermée : on précharge la suivante.
                            rewardedAd = null
                            loadRewarded()
                        }
                        override fun onAdFailedToShowFullScreenContent(e: AdError) {
                            Log.e("REWARD", "échec affichage : ${e.code} ${e.message}")
                            rewardedAd = null
                            loadRewarded()
                            notifyRewardFailed()
                        }
                    }
                }
                override fun onAdFailedToLoad(error: LoadAdError) {
                    // Pas de remplissage / erreur : on retentera au prochain appel.
                    rewardedAd = null
                    Log.e("REWARD", "échec chargement : ${error.code} ${error.message}")
                }
            }
        )
    }

    /** Appelé depuis le JS (onUndoClick) quand les annulations gratuites sont épuisées. */
    fun showRewardedAd() {
        Log.d("REWARD", "showRewardedAd() — pub prête ? ${rewardedAd != null}")
        val ad = rewardedAd
        if (ad != null) {
            ad.show(this) { _ ->
                // L'utilisateur a regardé la pub → on autorise l'annulation côté JS.
                webView.post {
                    webView.evaluateJavascript(
                        "if(typeof onRewardEarned==='function')onRewardEarned();", null
                    )
                }
            }
        } else {
            // Pas encore prête (remplissage) : on relance un chargement et on prévient le JS.
            loadRewarded()
            notifyRewardFailed()
        }
    }

    private fun notifyRewardFailed() {
        webView.post {
            webView.evaluateJavascript(
                "if(typeof onRewardFailed==='function')onRewardFailed();", null
            )
        }
    }

    fun onMessageReceived(data: Map<String, String>) {
        val json = data.entries.joinToString(",") { "\"${it.key}\":\"${it.value}\"" }
        injectNotification("{$json}")
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        // Retour des réglages du téléphone : l'état des notifications a pu changer.
        if (pageReady) webView.evaluateJavascript(
            "if(typeof renderPrivacySettings==='function')renderPrivacySettings();", null
        )
        adView.resume()
        // Si une mise à jour flexible a été téléchargée pendant que l'app était en arrière-plan
        appUpdateManager.appUpdateInfo.addOnSuccessListener { info ->
            if (info.installStatus() == InstallStatus.DOWNLOADED) {
                webView.post {
                    webView.evaluateJavascript(
                        "if(typeof onUpdateReady==='function')onUpdateReady();", null
                    )
                }
            }
        }
    }
    override fun onPause() { super.onPause(); webView.onPause(); adView.pause() }
    override fun onDestroy() {
        super.onDestroy()
        appUpdateManager.unregisterListener(installStateListener)
        adView.destroy()
    }
}
