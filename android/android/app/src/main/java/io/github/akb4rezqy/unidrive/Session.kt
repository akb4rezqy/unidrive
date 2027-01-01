package io.github.akb4rezqy.unidrive

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.IOException
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

val JSON_TYPE = "application/json".toMediaType()

object Server {
    private const val OCTET = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)"
    private val PRIVATE_IPV4 = Regex("(127|10)(\\.$OCTET){3}|192\\.168(\\.$OCTET){2}|172\\.(1[6-9]|2\\d|3[01])(\\.$OCTET){2}")
    private val PRIVATE_IPV6 = Regex("::1|f[cd][0-9a-f]{2}:.*")

    /** Turns what someone types into the server's address, or null. Plain HTTP only works with a private IP address. */
    fun parse(text: String): HttpUrl? {
        val trimmed = text.trim().trimEnd('/')
        val url = (if ("://" in trimmed) trimmed else "https://$trimmed").toHttpUrlOrNull() ?: return null
        if (!url.isHttps && !PRIVATE_IPV4.matches(url.host) && !PRIVATE_IPV6.matches(url.host)) return null
        return HttpUrl.Builder().scheme(url.scheme).host(url.host).port(url.port).build()
    }
}

/** The server refused the request, so trying again will not help. */
class Refused(message: String) : IOException(message)

/** Who is signed in where. Tokens are encrypted with a key that never leaves the Android Keystore. */
object Session {
    private lateinit var store: SharedPreferences
    private val renewing = Any()

    fun start(context: Context) {
        store = context.getSharedPreferences("unidrive", Context.MODE_PRIVATE)
    }

    private val secret = setOf("access", "refresh")

    operator fun get(key: String): String? {
        val value = store.getString(key, null) ?: return null
        // A key lost to a security reset only means signing in again.
        return if (key in secret) runCatching { Vault.open(value) }.getOrNull() else value
    }

    fun put(values: Map<String, String?>) {
        val edit = store.edit()
        for ((key, value) in values) edit.putString(key, if (value != null && key in secret) Vault.seal(value) else value)
        edit.apply()
    }

    val api: HttpUrl
        get() = (this["server"]?.let(Server::parse) ?: throw Refused("Sign in first.")).newBuilder().addPathSegment("api").build()

    /** An address below the API, such as /files/1/download. */
    fun url(path: String): HttpUrl {
        val url = (api.toString() + path).toHttpUrlOrNull() ?: throw Refused("Bad address.")
        if (url.pathSegments.firstOrNull() != "api") throw Refused("Bad address.")
        return url
    }

    val client: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

    /** Sends the login with every request to this server, and renews it once when it has expired. */
    val signedIn: OkHttpClient = client.newBuilder()
        .addInterceptor { chain ->
            val request = chain.request()
            val home = api
            if (request.url.host != home.host || request.url.port != home.port) return@addInterceptor chain.proceed(request)
            val token = this["access"]
            val answer = chain.proceed(request.withToken(token))
            if (answer.code != 401 || !renew(token)) return@addInterceptor answer
            answer.close()
            chain.proceed(request.withToken(this["access"]))
        }
        .build()

    private fun Request.withToken(token: String?) = newBuilder().header("Authorization", "Bearer $token").build()

    private fun renew(used: String?): Boolean = synchronized(renewing) {
        // Another transfer may have renewed it already.
        if (this["access"] != used) return true
        val refresh = this["refresh"] ?: return false
        val body = JSONObject().put("refreshToken", refresh).toString().toRequestBody(JSON_TYPE)
        client.newCall(Request.Builder().url(url("/auth/refresh")).post(body).build()).execute().use {
            if (it.code >= 500) throw IOException("The server is not ready.")
            if (!it.isSuccessful) return false
            put(mapOf("access" to JSONObject(it.body!!.string()).getString("accessToken")))
            true
        }
    }

    private object Vault {
        private const val ALIAS = "unidrive-session"
        private const val CIPHER = "AES/GCM/NoPadding"
        private const val IV = 12

        private fun key(): SecretKey {
            val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (keys.getKey(ALIAS, null) as? SecretKey)?.let { return it }
            val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build()
            return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
        }

        fun seal(text: String): String {
            val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
            return Base64.encodeToString(cipher.iv + cipher.doFinal(text.toByteArray()), Base64.NO_WRAP)
        }

        fun open(text: String): String {
            val raw = Base64.decode(text, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, IV)) }
            return String(cipher.doFinal(raw, IV, raw.size - IV))
        }
    }
}

/** Throws with the server's own message when it refused. Server errors can be tried again, refusals cannot. */
fun Response.orThrow(): Response {
    if (isSuccessful) return this
    val message = runCatching { JSONObject(body!!.string()).getString("message") }.getOrNull()
    close()
    if (code == 401) throw Refused("Your sign-in has expired. Sign in again.")
    val text = message?.take(300) ?: "The server answered with error $code."
    throw if (code >= 500 || code == 429) IOException(text) else Refused(text)
}
