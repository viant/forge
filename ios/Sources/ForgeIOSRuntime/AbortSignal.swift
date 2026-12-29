extension ActionHookRuntime {
    // JavaScriptCore does not supply DOM cancellation primitives. The signal
    // and its listeners live only in the originating projection's JSContext.
    static let abortScript = #"""
        (() => {
          if (globalThis.AbortController && globalThis.AbortSignal) return;
          const key = Symbol(), states = new WeakMap();
          class AbortSignal {
            constructor(token) {
              if (token !== key) throw new TypeError('Illegal constructor');
              states.set(this, {aborted:false, listeners:new Set(), handler:null,
                onabort:event=>this.onabort?.call(this,event)});
            }
            static abort(reason) {
              const controller = new AbortController();
              controller.abort(reason);
              return controller.signal;
            }
            get aborted() { return states.get(this).aborted; }
            get reason() { return states.get(this).reason; }
            get onabort() { return states.get(this).handler; }
            set onabort(listener) {
              const state = states.get(this);
              state.handler = typeof listener === 'function' ? listener : null;
              if (state.handler) this.addEventListener('abort', state.onabort);
              else this.removeEventListener('abort', state.onabort);
            }
            throwIfAborted() { if (this.aborted) throw this.reason; }
            addEventListener(type, listener) {
              if (type === 'abort' && listener && !this.aborted) states.get(this).listeners.add(listener);
            }
            removeEventListener(type, listener) {
              if (type === 'abort') states.get(this).listeners.delete(listener);
            }
          }
          class AbortController {
            constructor() {
              Object.defineProperty(this, 'signal', {value:new AbortSignal(key)});
            }
            abort(reason) {
              const signal = this.signal, state = states.get(signal);
              if (state.aborted) return;
              state.aborted = true;
              state.reason = reason === undefined
                ? Object.assign(new Error('The operation was aborted.'), {name:'AbortError'}) : reason;
              const event = Object.freeze({type:'abort', target:signal, currentTarget:signal});
              const notify = listener => {
                // A failing listener cannot prevent later listeners from observing cancellation.
                try {
                  if (typeof listener === 'function') listener.call(signal, event);
                  else listener?.handleEvent?.(event);
                } catch {}
              };
              for (const listener of state.listeners) notify(listener);
              state.listeners.clear();
            }
          }
          Object.assign(globalThis, {AbortController, AbortSignal});
        })();
        """#
}

extension ForgeRuntime {
    // A projection is suspended in JavaScriptCore during a native read. Reuse
    // the same admission check on owner notifications to interrupt the loader
    // immediately, even when the editor can no longer execute JavaScript.
    func readUntilSuperseded(scope: MutationScope, dialog: String?,
                             current: @escaping @Sendable () async -> Bool,
                             load: @escaping @Sendable () async throws -> DataSourceFetchResult) async throws -> DataSourceFetchResult {
        let source = scope.identity.dataSourceID(ref: scope.source)
        return try await withThrowingTaskGroup(of: DataSourceFetchResult.self) { group in
            defer { group.cancelAll() }
            func watch<Value>(_ signal: Signal<Value>) async {
                let changes = await signal.stream(includeCurrent: false)
                group.addTask {
                    for await _ in changes {
                        guard await current() else { break }
                    }
                    throw CancellationError()
                }
            }
            await watch(signals.metadata(windowID: scope.identity.windowID))
            await watch(signals.form(dataSourceID: scope.identity.windowFormID()))
            await watch(signals.form(dataSourceID: source))
            await watch(signals.input(dataSourceID: source))
            await watch(signals.selection(dataSourceID: source))
            await watch(signals.collection(dataSourceID: source))
            await watch(signals.metrics(dataSourceID: source))
            await watch(signals.control(dataSourceID: source))
            if let dialog { await watch(signals.dialog(dialogID: dialog)) }
            group.addTask(operation: load)
            guard let result = try await group.next() else { throw CancellationError() }
            return result
        }
    }
}
