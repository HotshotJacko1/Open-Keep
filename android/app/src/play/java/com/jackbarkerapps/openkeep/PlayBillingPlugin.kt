// Copyright (c) 2026. Licensed under AGPLv3.
package com.jackbarkerapps.openkeep

import android.content.Intent
import android.net.Uri
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingFlowParams.ProductDetailsParams.SubscriptionProductReplacementParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Google Play subscriptions (Open Keep Supporter and Open Keep Cloud), Play
 * flavor only: the F-Droid build has neither this class nor the billing library
 * (`playImplementation` in app/build.gradle). The web side is
 * src/lib/play-billing.ts, which treats a missing plugin as "not available".
 *
 * Every purchase is acknowledged here as soon as Play reports it as purchased,
 * whether it came back from the purchase flow, from getPurchases() on a later
 * launch, or from the listener. Play refunds a purchase that isn't acknowledged
 * within three days, and this app has no server to do it.
 */
@CapacitorPlugin(name = "PlayBilling")
class PlayBillingPlugin : Plugin(), PurchasesUpdatedListener {
    private lateinit var client: BillingClient

    /** From the last getProducts(); a purchase needs the ProductDetails object itself. */
    private val products = mutableMapOf<String, ProductDetails>()

    /** The purchase() call waiting for Play's purchase screen to close. */
    private var purchaseCall: PluginCall? = null

    private val waitingForConnection = mutableListOf<(BillingResult) -> Unit>()

    override fun load() {
        client = BillingClient.newBuilder(context)
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build()
    }

    override fun handleOnDestroy() {
        if (::client.isInitialized) client.endConnection()
    }

    private fun withConnection(block: (BillingResult) -> Unit) {
        if (client.isReady) {
            block(BillingResult.newBuilder().setResponseCode(BillingResponseCode.OK).build())
            return
        }
        synchronized(waitingForConnection) {
            waitingForConnection.add(block)
            if (waitingForConnection.size > 1) return
        }
        client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) = finishConnecting(result)

            override fun onBillingServiceDisconnected() {
                // enableAutoServiceReconnection() reconnects on the next call; only
                // callers still waiting for this attempt need an answer.
                finishConnecting(
                    BillingResult.newBuilder().setResponseCode(BillingResponseCode.SERVICE_DISCONNECTED).build(),
                )
            }
        })
    }

    private fun finishConnecting(result: BillingResult) {
        val waiting = synchronized(waitingForConnection) {
            val copy = waitingForConnection.toList()
            waitingForConnection.clear()
            copy
        }
        waiting.forEach { it(result) }
    }

    /**
     * The subscriptions with each base plan and the offers this account can use.
     * Play only lists an offer the account is eligible for, so a free trial for
     * people who never subscribed doesn't come back for someone who did.
     */
    @PluginMethod
    fun getProducts(call: PluginCall) {
        val ids = call.getArray("productIds")?.toList<String>().orEmpty()
        if (ids.isEmpty()) {
            call.reject("productIds is required", "invalid_argument")
            return
        }
        withConnection { connection ->
            if (connection.responseCode != BillingResponseCode.OK) {
                rejectWith(call, connection)
                return@withConnection
            }
            val params = QueryProductDetailsParams.newBuilder()
                .setProductList(
                    ids.map {
                        QueryProductDetailsParams.Product.newBuilder()
                            .setProductId(it)
                            .setProductType(ProductType.SUBS)
                            .build()
                    },
                )
                .build()
            client.queryProductDetailsAsync(params) { result, details ->
                if (result.responseCode != BillingResponseCode.OK) {
                    rejectWith(call, result)
                    return@queryProductDetailsAsync
                }
                val list = JSArray()
                for (product in details.productDetailsList) {
                    synchronized(products) { products[product.productId] = product }
                    list.put(productJson(product))
                }
                val unfetched = JSArray()
                details.unfetchedProductList.forEach { unfetched.put(it.productId) }
                call.resolve(JSObject().apply {
                    put("products", list)
                    put("unfetched", unfetched)
                })
            }
        }
    }

    /**
     * Opens Play's purchase screen for one base plan or offer. With
     * oldPurchaseToken it switches an existing subscription of the same product
     * to this plan. Between base plans of one subscription Play only accepts
     * CHARGE_FULL_PRICE (switch now, charge the new price now) or
     * WITHOUT_PRORATION (switch now, new price from the next renewal); any other
     * mode fails with DEVELOPER_ERROR. replacementMode picks one of those two;
     * without it Play uses the base plan's default from Play Console.
     */
    @PluginMethod
    fun purchase(call: PluginCall) {
        val productId = call.getString("productId")
        val offerToken = call.getString("offerToken")
        if (productId.isNullOrEmpty() || offerToken.isNullOrEmpty()) {
            call.reject("productId and offerToken are required", "invalid_argument")
            return
        }
        val product = synchronized(products) { products[productId] }
        if (product == null) {
            call.reject("Call getProducts() before purchase()", "product_not_loaded")
            return
        }
        val activity = activity
        if (activity == null) {
            call.reject("No activity", "unavailable")
            return
        }
        if (purchaseCall != null) {
            call.reject("A purchase is already in progress", "busy")
            return
        }
        withConnection { connection ->
            if (connection.responseCode != BillingResponseCode.OK) {
                rejectWith(call, connection)
                return@withConnection
            }
            val oldPurchaseToken = call.getString("oldPurchaseToken")?.takeIf { it.isNotEmpty() }
            val replacementMode = replacementModeOf(call.getString("replacementMode"))
            val productParams = BillingFlowParams.ProductDetailsParams.newBuilder()
                .setProductDetails(product)
                .setOfferToken(offerToken)
            if (oldPurchaseToken != null && replacementMode != null) {
                productParams.setSubscriptionProductReplacementParams(
                    SubscriptionProductReplacementParams.newBuilder()
                        .setOldProductId(productId)
                        .setReplacementMode(replacementMode)
                        .build(),
                )
            }
            val builder = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(productParams.build()))
            if (oldPurchaseToken != null) {
                builder.setSubscriptionUpdateParams(
                    BillingFlowParams.SubscriptionUpdateParams.newBuilder()
                        .setOldPurchaseToken(oldPurchaseToken)
                        .build(),
                )
            }
            call.setKeepAlive(true)
            purchaseCall = call
            activity.runOnUiThread {
                val result = client.launchBillingFlow(activity, builder.build())
                if (result.responseCode != BillingResponseCode.OK) {
                    takePurchaseCall()?.let { rejectWith(it, result) }
                }
                // Otherwise Play's screen is up and onPurchasesUpdated answers the call.
            }
        }
    }

    override fun onPurchasesUpdated(result: BillingResult, purchases: MutableList<Purchase>?) {
        val call = takePurchaseCall()
        when (result.responseCode) {
            BillingResponseCode.OK -> acknowledgeAll(purchases.orEmpty()) { list ->
                val outcome = if (purchases.orEmpty().any { it.purchaseState == Purchase.PurchaseState.PURCHASED }) {
                    "purchased"
                } else {
                    "pending"
                }
                if (call != null) {
                    call.resolve(JSObject().apply {
                        put("outcome", outcome)
                        put("purchases", list)
                    })
                } else {
                    // A pending payment that went through later, or a purchase
                    // made outside this app (a promo code in the Play Store).
                    notifyListeners("purchasesUpdated", JSObject().apply { put("purchases", list) })
                }
            }
            BillingResponseCode.USER_CANCELED -> call?.resolve(JSObject().apply {
                put("outcome", "cancelled")
                put("purchases", JSArray())
            })
            else -> call?.let { rejectWith(it, result) }
        }
    }

    /** Active subscriptions on this Google account (Play's cache, so it works offline too). */
    @PluginMethod
    fun getPurchases(call: PluginCall) {
        withConnection { connection ->
            if (connection.responseCode != BillingResponseCode.OK) {
                rejectWith(call, connection)
                return@withConnection
            }
            val params = QueryPurchasesParams.newBuilder().setProductType(ProductType.SUBS).build()
            client.queryPurchasesAsync(params) { result, purchases ->
                if (result.responseCode != BillingResponseCode.OK) {
                    rejectWith(call, result)
                    return@queryPurchasesAsync
                }
                acknowledgeAll(purchases) { list ->
                    call.resolve(JSObject().apply { put("purchases", list) })
                }
            }
        }
    }

    /** Play's own page for a subscription (cancel, change payment method), or for all of them. */
    @PluginMethod
    fun manageSubscriptions(call: PluginCall) {
        val productId = call.getString("productId")
        val url = if (productId.isNullOrEmpty()) {
            "https://play.google.com/store/account/subscriptions"
        } else {
            "https://play.google.com/store/account/subscriptions?sku=${Uri.encode(productId)}&package=${Uri.encode(context.packageName)}"
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Couldn't open Google Play", "unavailable", e)
        }
    }

    private fun takePurchaseCall(): PluginCall? {
        val call = purchaseCall ?: return null
        purchaseCall = null
        call.setKeepAlive(false)
        return call
    }

    /** Acknowledges every purchased, unacknowledged purchase, then hands back all of them as JSON. */
    private fun acknowledgeAll(purchases: List<Purchase>, done: (JSArray) -> Unit) {
        val acknowledged = mutableSetOf<String>()
        val toAcknowledge = purchases.filter {
            it.purchaseState == Purchase.PurchaseState.PURCHASED && !it.isAcknowledged
        }
        val finish = {
            val list = JSArray()
            purchases.forEach { list.put(purchaseJson(it, it.purchaseToken in acknowledged)) }
            done(list)
        }
        if (toAcknowledge.isEmpty()) {
            finish()
            return
        }
        var remaining = toAcknowledge.size
        toAcknowledge.forEach { purchase ->
            val params = AcknowledgePurchaseParams.newBuilder().setPurchaseToken(purchase.purchaseToken).build()
            client.acknowledgePurchase(params) { result ->
                val last = synchronized(acknowledged) {
                    if (result.responseCode == BillingResponseCode.OK) acknowledged.add(purchase.purchaseToken)
                    remaining -= 1
                    remaining == 0
                }
                // Not acknowledged (offline, say): the next getPurchases() tries again.
                if (last) finish()
            }
        }
    }

    private fun rejectWith(call: PluginCall, result: BillingResult) {
        call.reject(result.debugMessage.ifEmpty { "Google Play billing error" }, codeName(result.responseCode))
    }

    companion object {
        /** The two modes Play allows between base plans of one subscription; anything else is left to Play. */
        private fun replacementModeOf(name: String?): Int? = when (name) {
            "charge_full_price" -> SubscriptionProductReplacementParams.ReplacementMode.CHARGE_FULL_PRICE
            "without_proration" -> SubscriptionProductReplacementParams.ReplacementMode.WITHOUT_PRORATION
            else -> null
        }

        private fun codeName(code: Int): String = when (code) {
            BillingResponseCode.USER_CANCELED -> "cancelled"
            BillingResponseCode.ITEM_ALREADY_OWNED -> "already_owned"
            BillingResponseCode.ITEM_UNAVAILABLE -> "item_unavailable"
            BillingResponseCode.BILLING_UNAVAILABLE -> "billing_unavailable"
            BillingResponseCode.FEATURE_NOT_SUPPORTED -> "billing_unavailable"
            BillingResponseCode.SERVICE_UNAVAILABLE,
            BillingResponseCode.SERVICE_DISCONNECTED,
            BillingResponseCode.NETWORK_ERROR -> "network"
            BillingResponseCode.DEVELOPER_ERROR -> "developer_error"
            else -> "error"
        }

        private fun productJson(product: ProductDetails): JSObject {
            val plans = JSArray()
            product.subscriptionOfferDetails.orEmpty().forEach { offer ->
                val phases = JSArray()
                offer.pricingPhases.pricingPhaseList.forEach { phase ->
                    phases.put(JSObject().apply {
                        put("formattedPrice", phase.formattedPrice)
                        put("priceAmountMicros", phase.priceAmountMicros)
                        put("currencyCode", phase.priceCurrencyCode)
                        put("billingPeriod", phase.billingPeriod)
                        put("billingCycleCount", phase.billingCycleCount)
                        put("recurrenceMode", phase.recurrenceMode)
                    })
                }
                val tags = JSArray()
                offer.offerTags.forEach { tags.put(it) }
                plans.put(JSObject().apply {
                    put("basePlanId", offer.basePlanId)
                    // Absent for the base plan itself.
                    offer.offerId?.let { put("offerId", it) }
                    put("offerToken", offer.offerToken)
                    put("offerTags", tags)
                    put("phases", phases)
                })
            }
            return JSObject().apply {
                put("productId", product.productId)
                put("name", product.name)
                put("offers", plans)
            }
        }

        private fun purchaseJson(purchase: Purchase, justAcknowledged: Boolean): JSObject {
            val ids = JSArray()
            purchase.products.forEach { ids.put(it) }
            return JSObject().apply {
                put("productIds", ids)
                put("purchaseToken", purchase.purchaseToken)
                purchase.orderId?.let { put("orderId", it) }
                put("purchaseTime", purchase.purchaseTime)
                put(
                    "state",
                    when (purchase.purchaseState) {
                        Purchase.PurchaseState.PURCHASED -> "purchased"
                        Purchase.PurchaseState.PENDING -> "pending"
                        else -> "unspecified"
                    },
                )
                put("acknowledged", purchase.isAcknowledged || justAcknowledged)
                put("autoRenewing", purchase.isAutoRenewing)
                put("suspended", purchase.isSuspended)
            }
        }
    }
}
