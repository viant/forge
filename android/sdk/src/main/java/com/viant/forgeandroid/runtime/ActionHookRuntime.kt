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
    private var nativeUuid = false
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
        fun script(nativeUuid: Boolean) = """
          (() => {
            const uuid = ($uuidHost)(globalThis, ${uuidReserve(nativeUuid)});
            let suspended = false;
            try {
            const records = ${if (slot != null) "($recordsBridge)($slot,uuid.revoke,${reads?.canWriteText == true})" else "null"};
            const __forge_module = ((crypto,globalThis,window,navigator,AbortController,AbortSignal) => ($code))(
                uuid.api,uuid.root,uuid.window,records?.navigator,uuid.root.AbortController,uuid.root.AbortSignal);
            const __forge_props = $propsJson;
            const __forge_fn_name = $fnNameJson;
            const lookup = name => String(name || "").split(".").filter(Boolean)
              .reduce((current, key) => current == null ? undefined : current[key], __forge_module);
            const __forge_fn = lookup(__forge_fn_name)$fallback;
            const result = typeof __forge_fn === "function"
              ? (records ? __forge_fn(__forge_props,records) : __forge_fn(__forge_props)) : null;
            const waiting = records?.started;
            const encoded = records ? records.finish(result) : JSON.stringify(result === undefined ? null : result);
            suspended = waiting;
            return encoded;
            } finally { if (!suspended) uuid.revoke(); }
          })()
        """.trimIndent()

        val test = testScriptEvaluator
        fun decode(text: String?): JsonElement? =
            text?.takeUnless { it.isBlank() || it == "null" }?.let(json::parseToJsonElement)
        fun pending(value: JsonElement?) = if (reads == null) null else (value as? JsonObject)?.get("requests") as? JsonArray
        var lease: JavaScriptIsolate? = null
        var suspended = false
        try {
            var frame = if (test != null) decode(test(script(false))) else evaluateWithSandbox(::script) { active, text ->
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
                            add(buildJsonObject { put("value", reads.fulfill(request.jsonObject)) })
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (stale: DataSourceRuntime.HookSuperseded) {
                            throw stale
                        } catch (failure: Exception) {
                            reads.requireCurrent()
                            failures += failure
                            add(buildJsonObject {
                                put("error", if ("writeText" in request.jsonObject) "Clipboard write failed." else "The requested records could not be loaded.")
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
                if ((frame as? JsonObject)?.get("aborted") == JsonPrimitive(true)) {
                    throw CancellationException("The action read was aborted.")
                }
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
                runCatching { test("globalThis[$slot]?.(null); delete globalThis[$slot]; 'closed'") }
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
        script: (Boolean) -> String, consume: (JavaScriptIsolate, String) -> JsonElement?
    ): JsonElement? = sandboxMutex.withLock {
        withContext(Dispatchers.Default) {
            idleCloseJob?.cancel()
            idleCloseJob = null
            check(JavaScriptSandbox.isSupported()) { "Android JavaScriptSandbox is not supported on this device." }
            val context = checkNotNull(applicationContext) { "ActionHookRuntime is not initialized." }
            try {
                val active = isolate ?: runInterruptible(Dispatchers.IO) { createIsolate(context) }
                val program = script(nativeUuid)
                val result = runInterruptible(Dispatchers.IO) { active.evaluateJavaScriptAsync(program).get() }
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
        return connected.createIsolate().also {
            isolate = it
            nativeUuid = it.evaluateJavaScriptAsync("typeof globalThis.crypto?.randomUUID").get() == "function"
        }
    }

    private fun closeSandbox() {
        runCatching { isolate?.close() }
        runCatching { sandbox?.close() }
        isolate = null
        sandbox = null
    }
}

private const val SANDBOX_IDLE_TIMEOUT_MILLIS = 10_000L

// AndroidX exposes no synchronous host callback. Reserve OS-generated values only
// on engines without Web Crypto. No response can return an unused ID for reuse.
internal const val UUIDS_PER_HOOK = 64

internal fun uuidReserve(nativeUuid: Boolean): String = if (nativeUuid) "null" else buildString(UUIDS_PER_HOOK * 39 + 1) {
    append('[')
    repeat(UUIDS_PER_HOOK) { index ->
        if (index != 0) append(',')
        append('"').append(java.util.UUID.randomUUID()).append('"')
    }
    append(']')
}

private const val uuidHost = """
  (host,ids) => {
    let next=0;
    const revoke=()=>{ids=null;};
    const native=typeof host.crypto?.randomUUID==='function';
    const api=native ? host.crypto : Object.freeze({
      randomUUID() {
        if (!ids || next>=ids.length) throw new Error('UUID reservation exhausted or expired.');
        return ids[next++];
      }
    });
    const abort=($abortSignalHost)(host);
    const root=native && abort===host ? host : Object.create(host,{
      crypto:{value:api}, AbortController:{value:abort.AbortController}, AbortSignal:{value:abort.AbortSignal}
    });
    return Object.freeze({api,root,window:host.window||root,revoke});
  }
"""

/** The bridge is lexical to one hook. Only a suspended operation installs a
 * continuation, and its isolate is disposed instead of returning to the pool. */
private const val recordsBridge = """
  (slot,revoke,canWrite) => {
    const queue = [];
    let invoked=false, direct=false, awaiting=false, resuming=false, written=false;
    const navigator = canWrite ? Object.freeze({clipboard:Object.freeze({
      writeText(text) {
        if (written || typeof text !== 'string' || !(direct || (resuming && awaiting)))
          throw Error('A clipboard write requires an active click.');
        written = true;
        return new Promise((resolve,reject) =>
          queue.push({request:{writeText:text},afterRead:!direct,resolve,reject}));
      }
    })}) : undefined;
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
      track, navigator,
      invoke(fn,args) {
        if (!canWrite) return fn(args);
        if (invoked) throw Error('The click was already handled.');
        invoked=true;
        direct=true;
        try {
          const result=fn(args);
          if (result && typeof result.then==='function' && queue.some(item=>item.request.ref)) {
            awaiting=true;
            const ended=()=>{awaiting=false;};
            result.then(ended,ended);
          }
          return result;
        } finally { direct=false; }
      },
      get started() { return pending > 0 || queue.length > 0; },
      fetch(ref, options = {}) {
        const {parameters = {}, filter = {}, page, pageSize, cache, invocationId, signal} = options;
        return new Promise((resolve,reject) =>
          queue.push({request:{ref,parameters,filter,page,pageSize,cache,invocationId,abortable:!!signal},signal,resolve,reject}));
      },
      finish(result) {
        if (!this.started) return JSON.stringify(result);
        if (result?.result && typeof result.result.then === 'function') {
          track(result.result.then(value => { result.result = value; }));
        }
        let outstanding;
        const take = () => {
          // A detached microtask may have queued a write while the click was
          // completing. Require its original returned promise to still own it.
          if (!awaiting && queue.some(item=>item.afterRead)) {
            delete globalThis[slot];
            revoke();
            return JSON.stringify({rejected:-1});
          }
          if (queue.some(item=>item.signal?.aborted)) {
            for (const item of queue.splice(0)) item.reject(item.signal?.reason);
            return JSON.stringify({aborted:true});
          }
          outstanding = queue.splice(0);
          return JSON.stringify({requests:outstanding.map(entry=>entry.request)});
        };
        globalThis[slot] = replies => {
          if (replies === null) { revoke(); delete globalThis[slot]; return 'closed'; }
          resuming = !!replies && awaiting && outstanding.some(item=>item.request.ref);
          if (replies) {
            replies.forEach((reply,i) => {
              const entry = outstanding[i];
              if (reply.error) {
                const failure = Object.assign(new Error(reply.error),{status:reply.status,code:reply.code,scope:reply.scope});
                failures.set(failure, reply.failure);
                entry.reject(failure);
              } else entry.resolve(Object.hasOwn(entry.request,'writeText') ? undefined : reply.value);
            });
            outstanding = null;
            return 'settled';
          }
          if (queue.length) return take();
          delete globalThis[slot];
          revoke();
          if (pending || rejected !== null) return JSON.stringify({rejected:rejected ?? -1});
          return JSON.stringify(result);
        };
        // Let already scheduled Promise callbacks abort before admitting transport.
        return queue.some(item=>item.signal) ? JSON.stringify({requests:[]}) : take();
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

internal const val projectedFormHandlers = """
    const sameFormValue = (a,b) => {
      if (a === b) return true;
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
      const keys = Object.keys(a);
      return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && sameFormValue(a[k],b[k]));
    };
    const formActions = (state,ref,effects) => {
      let accepted = state.acceptedForm ?? state.form ?? {};
      const write = (payload,seed) => {
        const values = payload?.values ?? (payload?.parameters ? {} : payload) ?? {};
        state.form = Object.keys(values).length ? values : (payload?.parameters ?? {});
        if (seed) accepted = state.form;
        effects.push({kind:seed ? 'seedForm' : 'form',ref,value:state.form});
        return true;
      };
      const isFormDirty = () => !sameFormValue(accepted,state.form ?? {});
      return {
        isFormDirty, isFormNotDirty:()=>!isFormDirty(),
        setFormData:payload=>write(payload,true),
        setEditedFormData:payload=>write(payload,false),
        resetFormDirty:()=>{
          accepted = state.form ?? {};
          effects.push({kind:'resetFormDirty',ref,value:accepted});
        }
      };
    };
"""

// Both native projections model the Web input signal. Keep intermediate values
// observable to the handler, but publish one request per explicit fetch boundary.
internal const val projectedInputHandlers = """
    (state,ref,effects) => {
      let pending;
      const stage = (patch,request) => {
        state.input = {...state.input,...patch};
        const previous = pending===undefined ? {} : effects[pending].value;
        if (pending!==undefined) effects[pending]=null;
        const value = {...previous,...patch,...request};
        pending = effects.push({kind:'request',ref,value})-1;
        if (request.trigger==='fetch') pending=undefined;
        return true;
      };
      return {
        setInputParameters: parameters => stage({parameters: parameters||{}},{}),
        setPage: (page,{cache}={}) => stage({page},{trigger:'page',cache}),
        setFilter: value => {
          const wrapped = value?.filter && typeof value.filter==='object';
          return wrapped ? stage({filter:value.filter,page:1},{trigger:'filter'})
                         : stage({filter:value||{}},{trigger:'rawFilter'});
        },
        fetchCollection: (options={}) => {
          const patch = options?.replaceFilter || options?.filter
            ? {filter:{...(options.replaceFilter ? {} : state.input?.filter),...options.filter}} : {};
          return stage(patch,{trigger:'fetch',cache:options?.cache});
        }
      };
    }
"""
