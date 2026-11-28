import {findControlSignal, findFormSignal, protectedDataSourceEpoch, protectedWindowEpoch} from '../core/store/signals.js';

const receipts = Symbol('fieldVerificationReceipts');
const canceled = error => error?.code === 'request_superseded' || error?.name === 'AbortError';

export async function runVerificationProbe(operation, {signal, current, attempts = 1, delay = 0, accept = () => true}) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
        if (!current()) return null;
        try {
            const result = await operation({signal, current});
            if (!current()) return null;
            if (attempt === attempts || accept(result)) return result;
        } catch (error) {
            if (!current()) return null;
            if (attempt === attempts || canceled(error)) throw error;
        }
        await new Promise(resolve => setTimeout(resolve, delay));
    }
    return null;
}

export function createFieldVerification(windowId, {key, editor, matches, joinPending = false, retainCancellation = false, onChange, onSettled}) {
    const owner = context => context?.signals?.windowControl;
    function read(context) {
        const entry = owner(context)?.[receipts]?.get(key);
        return entry?.current() ? entry : null;
    }
    function invalidate(context) {
        const entries = owner(context)?.[receipts];
        entries?.get(key)?.retire();
        entries?.delete(key);
        onChange?.(context, null);
    }
    async function run(context, input, operation) {
        const scope = owner(context);
        const field = editor(context);
        const sourceId = field?.identity?.dataSourceId;
        const form = field?.signals?.form;
        if (!scope || !form || !sourceId) return null;
        const entries = scope[receipts] ??= new Map();
        const previous = entries.get(key);
        if (joinPending && previous?.status === 'pending' && previous.form === form && previous.current()
            && matches(input, form.peek())) return previous.pending;
        previous?.retire();
        const abort = new AbortController();
        const windowEpoch = protectedWindowEpoch(windowId);
        const sourceEpoch = protectedDataSourceEpoch(sourceId);
        const entry = {input, context, form, status:'pending'};
        let unsubscribe;
        entry.retire = () => {
            unsubscribe?.();
            abort.abort();
            if (entries.get(key) === entry) entries.delete(key);
        };
        entry.current = () => entries.get(key) === entry
            && findControlSignal(windowId) === scope
            && findFormSignal(sourceId) === form
            && protectedWindowEpoch(windowId) === windowEpoch
            && protectedDataSourceEpoch(sourceId) === sourceEpoch
            && matches(input, form.peek());
        entries.set(key, entry);
        unsubscribe = form.subscribe(value => {
            if (!matches(input, value)) entry.retire();
        });
        async function complete() {
            if (!entry.current()) return null;
            try {
                const result = await operation({signal:abort.signal, current:entry.current});
                if (!entry.current()) return null;
                Object.assign(entry, {status:'complete', result});
            } catch (error) {
                if (!entry.current()) return null;
                if (canceled(error) && !retainCancellation) {
                    invalidate(context);
                    return null;
                }
                Object.assign(entry, {status:'failed', error});
            }
            onSettled?.(context, entry);
            return entry.current() ? entry : null;
        }
        let settle, reject;
        entry.pending = new Promise((resolve, fail) => {
            settle = resolve;
            reject = fail;
        });
        onChange?.(context, entry);
        complete().then(settle, reject);
        return entry.pending;
    }
    return {read, invalidate, run};
}
