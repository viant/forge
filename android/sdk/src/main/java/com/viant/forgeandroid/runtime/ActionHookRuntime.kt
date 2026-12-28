package com.viant.forgeandroid.runtime

import android.content.Context
import androidx.javascriptengine.JavaScriptIsolate
import androidx.javascriptengine.JavaScriptSandbox
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

object ActionHookRuntime {
    private val json = Json { ignoreUnknownKeys = true }
    private val sandboxMutex = Mutex()
    private val sandboxScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Volatile
    private var applicationContext: Context? = null

    private var sandbox: JavaScriptSandbox? = null
    private var isolate: JavaScriptIsolate? = null
    private var idleCloseJob: Job? = null
    private var leasedIsolates = 0

    @Volatile
    internal var testScriptEvaluator: (suspend (String) -> String?)? = null

    fun initialize(context: Context) {
        applicationContext = context.applicationContext
    }

    suspend fun invoke(
        code: String,
        functionName: String,
        props: JsonElement = JsonObject(emptyMap())
    ): JsonElement? = invoke(code, functionName, props, fallbackName = null)

    internal suspend fun invoke(
        code: String, functionName: String, props: JsonElement, fallbackName: String?,
        reads: DataSourceRuntime.HookReads? = null
    ): JsonElement? {
        val propsJson = json.encodeToString(JsonElement.serializer(), props)
        val fnNameJson = json.encodeToString(functionName)
        val fallback = fallbackName?.let { " || lookup(" + json.encodeToString(it) + ")" }.orEmpty()
        val slot = if (reads == null) null else json.encodeToString(java.util.UUID.randomUUID().toString())
        val script = """
          (() => {
            const __forge_module = ($code);
            const __forge_props = $propsJson;
            const __forge_fn_name = $fnNameJson;
            const lookup = name => String(name || "").split(".").filter(Boolean)
              .reduce((current, key) => current == null ? undefined : current[key], __forge_module);
            const __forge_fn = lookup(__forge_fn_name)$fallback;
            const records = ${if (slot != null) "($recordsBridge)($slot)" else "null"};
            const result = typeof __forge_fn === "function"
              ? (records ? __forge_fn(__forge_props,records) : __forge_fn(__forge_props)) : null;
            return records ? records.finish(result) : JSON.stringify(result === undefined ? null : result);
          })()
        """.trimIndent()

        val test = testScriptEvaluator
        fun decode(text: String?): JsonElement? =
            text?.takeUnless { it.isBlank() || it == "null" }?.let(json::parseToJsonElement)
        fun pending(value: JsonElement?) = if (reads == null) null else (value as? JsonObject)?.get("requests") as? JsonArray
        var lease: JavaScriptIsolate? = null
        var suspended = false
        try {
            var frame = if (test != null) decode(test(script)) else evaluateWithSandbox(script) { active, text ->
                val parsed = decode(text)
                // Relinquish the shared slot before releasing the lock. No other operation
                // can enter an isolate that holds an unfinished callback.
                if (pending(parsed) != null) {
                    isolate = null
                    lease = active
                    leasedIsolates++
                }
                parsed
            }
            if (reads == null || pending(frame) == null) return frame
            suspended = true
            suspend fun turn(script: String): String? {
                currentCoroutineContext().ensureActive()
                return if (test != null) test(script) else runInterruptible(Dispatchers.IO) {
                    checkNotNull(lease).evaluateJavaScriptAsync(script).get()
                }
            }
            val failures = mutableListOf<Exception>()
            while (true) {
                val requests = pending(frame) ?: break
                val replies = buildJsonArray {
                    for (request in requests) {
                        try {
                            add(buildJsonObject { put("value", reads.fetch(request.jsonObject)) })
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            reads.requireCurrent()
                            failures += failure
                            add(buildJsonObject {
                                put("error", "The requested records could not be loaded.")
                                put("failure", failures.lastIndex)
                                if (failure is HttpResponseException) {
                                    put("status", failure.status)
                                    failure.code?.let { put("code", it) }
                                    failure.scope?.let { put("scope", it) }
                                }
                            })
                        }
                    }
                }
                reads.requireCurrent()
                // A separate engine turn lets the JS microtask queue settle an arbitrary
                // chain of awaits. Resume the original closure, never the module body.
                if (requests.isNotEmpty()) turn("globalThis[$slot]($replies)")
                frame = decode(turn("globalThis[$slot]()"))
                reads.requireCurrent()
                val rejected = (frame as? JsonObject)?.get("rejected") as? JsonPrimitive
                if (rejected != null) {
                    val failure = rejected.intOrNull?.let(failures::getOrNull)
                    throw failure ?: IllegalStateException("The dependent action failed.")
                }
            }
            return frame
        } finally {
            reads?.close()
            if (suspended && test != null) withContext(NonCancellable) {
                runCatching { test("delete globalThis[$slot]; 'closed'") }
            }
            lease?.let { active ->
                withContext(NonCancellable + Dispatchers.IO) {
                    sandboxMutex.withLock {
                        runCatching { active.close() }
                        leasedIsolates--
                        if (leasedIsolates == 0) scheduleIdleClose()
                    }
                }
            }
        }
    }

    private suspend fun evaluateWithSandbox(
        script: String, consume: (JavaScriptIsolate, String) -> JsonElement?
    ): JsonElement? = sandboxMutex.withLock {
        withContext(Dispatchers.Default) {
            idleCloseJob?.cancel()
            idleCloseJob = null
            check(JavaScriptSandbox.isSupported()) { "Android JavaScriptSandbox is not supported on this device." }
            val context = checkNotNull(applicationContext) { "ActionHookRuntime is not initialized." }
            try {
                val active = isolate ?: runInterruptible(Dispatchers.IO) { createIsolate(context) }
                val result = runInterruptible(Dispatchers.IO) { active.evaluateJavaScriptAsync(script).get() }
                consume(active, result).also { if (leasedIsolates == 0) scheduleIdleClose() }
            } catch (error: Throwable) {
                if (leasedIsolates == 0) closeSandbox() else {
                    runCatching { isolate?.close() }
                    isolate = null
                }
                throw error
            }
        }
    }

    private fun scheduleIdleClose() {
        idleCloseJob?.cancel()
        idleCloseJob = sandboxScope.launch {
            delay(SANDBOX_IDLE_TIMEOUT_MILLIS)
            sandboxMutex.withLock {
                closeSandbox()
                idleCloseJob = null
            }
        }
    }

    private fun createIsolate(context: Context): JavaScriptIsolate {
        val connected = sandbox ?: JavaScriptSandbox.createConnectedInstanceAsync(context).get().also { sandbox = it }
        return connected.createIsolate().also { isolate = it }
    }

    private fun closeSandbox() {
        runCatching { isolate?.close() }
        runCatching { sandbox?.close() }
        isolate = null
        sandbox = null
    }
}

private const val SANDBOX_IDLE_TIMEOUT_MILLIS = 10_000L

/** The bridge is lexical to one hook. Only a suspended operation installs a
 * continuation, and its isolate is disposed instead of returning to the pool. */
private const val recordsBridge = """
  slot => {
    const queue = [];
    const failures = new WeakMap();
    let pending = 0, rejected = null;
    const track = value => {
      if (value && typeof value.then === 'function') {
        ++pending;
        value.then(() => --pending, error => { rejected = failures.get(error) ?? -1; --pending; });
      }
      return value;
    };
    return {
      track,
      get started() { return pending > 0 || queue.length > 0; },
      fetch(ref, options = {}) {
        if (options.signal?.aborted) return Promise.reject(new Error('Read cancelled.'));
        const {parameters = {}, filter = {}, page, pageSize, cache, invocationId} = options;
        return new Promise((resolve,reject) =>
          queue.push({request:{ref,parameters,filter,page,pageSize,cache,invocationId},resolve,reject}));
      },
      finish(result) {
        if (!this.started) return JSON.stringify(result);
        if (result?.result && typeof result.result.then === 'function') {
          track(result.result.then(value => { result.result = value; }));
        }
        let outstanding;
        const take = () => {
          outstanding = queue.splice(0);
          return JSON.stringify({requests:outstanding.map(entry=>entry.request)});
        };
        globalThis[slot] = replies => {
          if (replies) {
            replies.forEach((reply,i) => {
              const entry = outstanding[i];
              if (reply.error) {
                const failure = Object.assign(new Error(reply.error),{status:reply.status,code:reply.code,scope:reply.scope});
                failures.set(failure, reply.failure);
                entry.reject(failure);
              } else entry.resolve(reply.value);
            });
            outstanding = null;
            return 'settled';
          }
          if (queue.length) return take();
          delete globalThis[slot];
          if (pending || rejected !== null) return JSON.stringify({rejected:rejected ?? -1});
          return JSON.stringify(result);
        };
        return take();
      }
    };
  }
"""

internal const val hookLookup = """
                const exported = path => {
                  if(!path) return undefined;
                  return path.split('.').reduce((object,key) =>
                    key && object && typeof object === 'object' && Object.hasOwn(object,key) ? object[key] : undefined, module);
                };
                const lookupHandler = key => {
                  const ns=actionNamespaces.find(alias=>typeof key==='string' && key.startsWith(alias+'.'));
                  const method=ns ? key.slice(ns.length+1) : (typeof key==='string' && !key.includes('.') ? key : null);
                  const fn = method && (Object.hasOwn(module,method) ? module[method] : exported(method));
                  if(typeof fn!=='function')throw Error('Missing action: '+key);
                  return records ? (...args) => records.track(fn(...args)) : fn;
                };
"""
