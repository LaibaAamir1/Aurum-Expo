package expo.modules.aurumkeystore

import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

/**
 * Aurum per-profile Android Keystore keys (Phase 4, decision K1 = A).
 *
 * - AES-128-GCM keys only, non-exportable, StrongBox when available, otherwise TEE.
 * - Device key ("aurum.p.<id>.dev"): usable only while the phone is unlocked (K2).
 * - Biometric key ("aurum.p.<id>.bio"): every use requires a strong biometric
 *   (BiometricPrompt + CryptoObject) and it is permanently invalidated when a new
 *   biometric is enrolled. Android cannot tell WHICH enrolled person authenticated.
 * - deleteKey + containsKey allow verified destruction (cryptographic erasure).
 *
 * All byte data crosses the bridge as base64 strings. Output = IV(12) ‖ ciphertext ‖ tag(16).
 */
class AurumKeystoreModule : Module() {
  private val keyStore: KeyStore by lazy { KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) } }

  override fun definition() = ModuleDefinition {
    Name("AurumKeystore")

    AsyncFunction("generateKey") { alias: String, biometric: Boolean ->
      generate(alias, biometric)
    }

    AsyncFunction("encrypt") { alias: String, dataB64: String ->
      val cipher = Cipher.getInstance(TRANSFORMATION)
      guard { cipher.init(Cipher.ENCRYPT_MODE, key(alias)) }
      b64(cipher.iv + guard { cipher.doFinal(unb64(dataB64)) })
    }

    AsyncFunction("decrypt") { alias: String, dataB64: String ->
      val data = unb64(dataB64)
      if (data.size < IV_BYTES + TAG_BYTES) throw CodedException("BAD_INPUT", "Sealed data too short", null)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      guard { cipher.init(Cipher.DECRYPT_MODE, key(alias), GCMParameterSpec(TAG_BITS, data, 0, IV_BYTES)) }
      b64(guard { cipher.doFinal(data, IV_BYTES, data.size - IV_BYTES) })
    }

    AsyncFunction("encryptWithBiometric") { alias: String, dataB64: String, title: String, subtitle: String, negative: String, promise: Promise ->
      withBiometric(alias, Cipher.ENCRYPT_MODE, unb64(dataB64), title, subtitle, negative, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("decryptWithBiometric") { alias: String, dataB64: String, title: String, subtitle: String, negative: String, promise: Promise ->
      withBiometric(alias, Cipher.DECRYPT_MODE, unb64(dataB64), title, subtitle, negative, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("deleteKey") { alias: String ->
      if (keyStore.containsAlias(alias)) keyStore.deleteEntry(alias)
      !keyStore.containsAlias(alias)
    }

    AsyncFunction("containsKey") { alias: String ->
      keyStore.containsAlias(alias)
    }

    AsyncFunction("securityLevel") { alias: String ->
      securityLevelOf(alias)
    }

    AsyncFunction("biometricStatus") {
      val ctx = appContext.reactContext ?: throw CodedException("NO_CONTEXT", "No context", null)
      val hasFingerprint = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)
      val status = when (BiometricManager.from(ctx).canAuthenticate(BIOMETRIC_STRONG)) {
        BiometricManager.BIOMETRIC_SUCCESS -> "available"
        BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "none_enrolled"
        BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> "no_hardware"
        BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> "unavailable"
        BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED -> "security_update_required"
        else -> "unavailable"
      }
      mapOf("status" to status, "hasFingerprintHardware" to hasFingerprint)
    }
  }

  // ---------------------------------------------------------------- key generation

  private fun generate(alias: String, biometric: Boolean): String {
    if (keyStore.containsAlias(alias)) keyStore.deleteEntry(alias)
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    try {
      generator.init(spec(alias, biometric, strongBox = true))
      generator.generateKey()
    } catch (e: Exception) {
      // StrongBox unavailable or unsupported for this key → fall back to the TEE.
      if (keyStore.containsAlias(alias)) keyStore.deleteEntry(alias)
      generator.init(spec(alias, biometric, strongBox = false))
      generator.generateKey()
    }
    return securityLevelOf(alias)
  }

  private fun spec(alias: String, biometric: Boolean, strongBox: Boolean): KeyGenParameterSpec {
    val b = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(128)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setRandomizedEncryptionRequired(true)
    if (biometric) {
      b.setUserAuthenticationRequired(true)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
      } else {
        @Suppress("DEPRECATION")
        b.setUserAuthenticationValidityDurationSeconds(-1)
      }
      b.setInvalidatedByBiometricEnrollment(true)
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      b.setUnlockedDeviceRequired(true)
    }
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) b.setIsStrongBoxBacked(true)
    return b.build()
  }

  private fun securityLevelOf(alias: String): String {
    val k = keyStore.getKey(alias, null) as? SecretKey ?: return "missing"
    return try {
      val info = SecretKeyFactory.getInstance(k.algorithm, ANDROID_KEYSTORE).getKeySpec(k, KeyInfo::class.java) as KeyInfo
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        when (info.securityLevel) {
          KeyProperties.SECURITY_LEVEL_STRONGBOX -> "strongbox"
          KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "tee"
          KeyProperties.SECURITY_LEVEL_SOFTWARE -> "software"
          else -> "unknown"
        }
      } else {
        @Suppress("DEPRECATION")
        if (info.isInsideSecureHardware) "tee" else "software"
      }
    } catch (e: Exception) {
      "unknown"
    }
  }

  // ---------------------------------------------------------------- biometric

  private fun withBiometric(alias: String, mode: Int, data: ByteArray, title: String, subtitle: String, negative: String, promise: Promise) {
    val activity = appContext.currentActivity as? FragmentActivity
      ?: return promise.reject(CodedException("NO_ACTIVITY", "No foreground activity", null))
    val cipher = Cipher.getInstance(TRANSFORMATION)
    try {
      if (mode == Cipher.ENCRYPT_MODE) {
        cipher.init(Cipher.ENCRYPT_MODE, key(alias))
      } else {
        if (data.size < IV_BYTES + TAG_BYTES) return promise.reject(CodedException("BAD_INPUT", "Sealed data too short", null))
        cipher.init(Cipher.DECRYPT_MODE, key(alias), GCMParameterSpec(TAG_BITS, data, 0, IV_BYTES))
      }
    } catch (e: Exception) {
      return promise.reject(mapError(e))
    }

    val callback = object : BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
        val c = result.cryptoObject?.cipher ?: return promise.reject(CodedException("BIOMETRIC_ERROR", "No cipher", null))
        try {
          val out = if (mode == Cipher.ENCRYPT_MODE) c.iv + c.doFinal(data) else c.doFinal(data, IV_BYTES, data.size - IV_BYTES)
          promise.resolve(b64(out))
        } catch (e: Exception) {
          promise.reject(mapError(e))
        }
      }

      override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
        val code = when (errorCode) {
          BiometricPrompt.ERROR_USER_CANCELED, BiometricPrompt.ERROR_NEGATIVE_BUTTON, BiometricPrompt.ERROR_CANCELED -> "CANCELED"
          BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> "LOCKOUT"
          BiometricPrompt.ERROR_NO_BIOMETRICS -> "NONE_ENROLLED"
          else -> "BIOMETRIC_ERROR"
        }
        promise.reject(CodedException(code, errString.toString(), null))
      }
      // onAuthenticationFailed: a single non-matching attempt; the system prompt stays open.
    }

    val info = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setSubtitle(subtitle)
      .setNegativeButtonText(negative)
      .setAllowedAuthenticators(BIOMETRIC_STRONG)
      .setConfirmationRequired(false)
      .build()
    BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
      .authenticate(info, BiometricPrompt.CryptoObject(cipher))
  }

  // ---------------------------------------------------------------- helpers

  private fun key(alias: String): SecretKey =
    keyStore.getKey(alias, null) as? SecretKey ?: throw CodedException("KEY_NOT_FOUND", "Key not found", null)

  private fun <T> guard(block: () -> T): T = try {
    block()
  } catch (e: CodedException) {
    throw e
  } catch (e: Exception) {
    throw mapError(e)
  }

  private fun mapError(e: Exception): CodedException = when (e) {
    is CodedException -> e
    is KeyPermanentlyInvalidatedException -> CodedException("KEY_INVALIDATED", "Key permanently invalidated", e)
    is UserNotAuthenticatedException -> CodedException("DEVICE_LOCKED", "Device must be unlocked", e)
    is AEADBadTagException -> CodedException("AUTH_FAILED", "Authentication tag mismatch", e)
    else -> CodedException("KEYSTORE_ERROR", e.javaClass.simpleName, e)
  }

  private fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
  private fun unb64(s: String): ByteArray = try {
    Base64.decode(s, Base64.NO_WRAP)
  } catch (e: IllegalArgumentException) {
    throw CodedException("BAD_INPUT", "Invalid base64", e)
  }

  companion object {
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BYTES = 16
    private const val TAG_BITS = 128
  }
}
