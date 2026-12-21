package com.slopus.happy.analytics

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.ProviderSignInException
import com.slopus.happy.agent.ProviderSignInRefusal

/**
 * One configuration change the person asked for, on the place on top:
 * `config_started` now, and `config_ended` as [block] ends: ok when it
 * returns, failed with [configError]'s reading of what it throws (which is
 * thrown on), cancelled when it is cancelled. What other events already
 * cover (sign-ins, pairing, a server made or joined, a gate's completion,
 * permission prompts) never comes here. [gate]: the setup step it is for,
 * from the signup chat's card.
 */
suspend fun <T> configuring(action: ConfigAction, providerKind: ProviderKind? = null, gate: OnboardingGateId? = null, block: suspend () -> T): T =
    Analytics.config(action, providerKind, gate).run(::configError, block)

/** Why a change failed, as `config_ended` names it: what the server said of the input first, else as `error_shown` reads it. */
fun configError(error: Throwable): ConfigError {
    if (error is ProviderSignInException) return when (error.refusal) {
        ProviderSignInRefusal.Forbidden -> ConfigError.Forbidden
        ProviderSignInRefusal.NotInstalled, ProviderSignInRefusal.NotSupported -> ConfigError.Unsupported
        ProviderSignInRefusal.Invalid -> ConfigError.InvalidCredential
        ProviderSignInRefusal.Conflict -> ConfigError.Conflict
        ProviderSignInRefusal.Other -> ConfigError.Refused
    }
    val status = (error as? AgentApiException)?.status
    return when (status) {
        400, 422 -> ConfigError.InvalidInput
        402 -> ConfigError.PaymentRequired
        else -> ConfigError.of(AnalyticsReasons.error(error))
    }
}

/** A provider's vendor (a connection's or credential's `vendor`) as `provider_kind`. */
fun providerKind(vendor: String?): ProviderKind = vendor?.let(OnboardingWalks::providerKind) ?: ProviderKind.Other
