package com.viant.forgeandroid.runtime

/** Script-local Web cancellation API. No host callbacks or persistent editor state. */
internal const val abortSignalHost = """
  host => {
    if (typeof host.AbortController === 'function' && typeof host.AbortSignal === 'function')
      return host;
    const signals = new WeakMap(), controllers = new WeakMap();
    const abort = (signal, reason) => {
      const state = signals.get(signal);
      if (state.aborted) return;
      state.aborted = true;
      state.reason = reason !== undefined ? reason :
        (typeof host.DOMException === 'function' ? new host.DOMException('The operation was aborted.', 'AbortError')
          : Object.assign(new Error('The operation was aborted.'), {name:'AbortError'}));
      const event = Object.freeze({type:'abort',target:signal,currentTarget:signal});
      for (const entry of [...state.listeners]) {
        if (!state.listeners.includes(entry)) continue;
        const listener = entry.listener;
        if (entry.once) signal.removeEventListener('abort',listener,entry.capture);
        try {
          if (typeof listener === 'function') listener.call(signal,event);
          else listener.handleEvent(event);
        } catch (_) { /* A throwing observer cannot prevent cancellation. */ }
      }
      state.listeners.length = 0;
    };
    class AbortSignal {
      constructor(token) {
        if (token !== signals) throw new TypeError('Illegal constructor');
        signals.set(this,{aborted:false,reason:undefined,listeners:[],onabort:null});
      }
      static abort(reason) {
        const signal = new AbortSignal(signals);
        abort(signal,reason);
        return signal;
      }
      get aborted() { return signals.get(this).aborted; }
      get reason() { return signals.get(this).reason; }
      throwIfAborted() { if (this.aborted) throw this.reason; }
      get onabort() { return signals.get(this).onabort; }
      set onabort(next) {
        const state=signals.get(this);
        if (!state.onabort && typeof next === 'function')
          this.addEventListener('abort',state.property = event => state.onabort?.call(this,event));
        if (state.onabort && typeof next !== 'function') this.removeEventListener('abort',state.property);
        state.onabort = typeof next === 'function' ? next : null;
      }
      addEventListener(type,listener,options) {
        if (type !== 'abort' || !listener || this.aborted) return;
        const capture=options===true || !!options?.capture;
        const list=signals.get(this).listeners;
        if (!list.some(x=>x.listener===listener && x.capture===capture))
          list.push({listener,capture,once:!!options?.once});
      }
      removeEventListener(type,listener,options) {
        if (type !== 'abort') return;
        const capture=options===true || !!options?.capture;
        const list=signals.get(this).listeners;
        const index=list.findIndex(x=>x.listener===listener && x.capture===capture);
        if (index>=0) list.splice(index,1);
      }
    }
    class AbortController {
      constructor() { controllers.set(this,new AbortSignal(signals)); }
      get signal() { return controllers.get(this); }
      abort(reason) { abort(this.signal,reason); }
    }
    return {AbortController,AbortSignal};
  }
"""
