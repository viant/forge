import equal from 'fast-deep-equal';
import {protectedDataSourceEpoch} from '../core/store/signals.js';
import {formatDataSourceError} from '../utils/dataSourceError.js';
import {createFieldVerification, runVerificationProbe} from './fieldVerification.js';

const invalidGroup = Symbol('invalid verification group');

async function browserReached(value, timeout, signal) {
    if (typeof value !== 'string' || typeof globalThis.fetch !== 'function' || signal.aborted) return false;
    try {
        const url = new URL(value);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    } catch (_) {
        return false;
    }
    const probe = new AbortController();
    const cancel = () => probe.abort();
    signal.addEventListener('abort', cancel, {once: true});
    const timer = setTimeout(cancel, timeout);
    try {
        await globalThis.fetch(value.replace(/^http:/, 'https:'), {
            mode: 'no-cors', credentials: 'omit', signal: probe.signal
        });
        return !probe.signal.aborted;
    } catch (_) {
        return false;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

function reachabilityFailure(error, fallback) {
    const status = Number(error?.status);
    if (error?.code === 'business_validation' || [401, 403, 408, 422].includes(status) || (status >= 500 && status < 600)) {
        return formatDataSourceError(error) || fallback;
    }
    return fallback;
}

function requestGroup(requests, identity, checkDuplicates) {
    if (requests == null) return null;
    if (!Array.isArray(requests)) return invalidGroup;
    if (!requests.length) return null;
    const keys = [];
    for (const request of requests) {
        if (!request || typeof request !== 'object' || Array.isArray(request)) return invalidGroup;
        // An empty slot marks an absent key. A present null occupies a slot.
        const tuple = identity.map(field => Object.hasOwn(request, field) ? [request[field]] : []);
        if (!tuple.some(([value]) => value != null && (typeof value !== 'string' || value.trim()))) return invalidGroup;
        if (checkDuplicates && keys.some(key => equal(key, tuple))) return invalidGroup;
        keys.push(tuple);
    }
    return {requests, identity: keys};
}

function groupOutcome(results, fallback) {
    const errors = new Set();
    const warnings = new Set();
    let warning = false;
    let confirmationRequired = false;
    for (const result of results) {
        for (const message of result.warnings || []) warnings.add(message);
        switch (result.status) {
            case 'error':
                for (const message of result.errors?.length ? result.errors : [fallback]) errors.add(message);
                break;
            case 'warning':
                warning = true;
                confirmationRequired ||= result.confirmationRequired === true;
                break;
        }
    }
    return {
        status: errors.size ? 'error' : warning ? 'warning' : 'verified',
        warnings: [...warnings], errors: [...errors],
        confirmationRequired: !errors.size && confirmationRequired
    };
}

function operations(windowId, spec) {
    const multiple = spec.multipleRequests === true;
    const browserProbe = !multiple && !spec.resultField && !spec.outputSource && spec.browserProbe;
    const reuseVerified = spec.reuseVerified === true;
    const retries = spec.retries || {};
    const binding = context => context.identity?.dataSourceRef === spec.form ? context : context.Context(spec.form);
    const form = context => binding(context)?.signals?.form?.peek?.() || {};
    const generation = context => binding(context)?.signals?.formStatus?.peek?.()?.version;
    const authorization = context => context.signals.authorization?.peek?.() ?? context.authorization;
    const call = (context, name, input) => context.lookupHandler(name)({...input, context});
    const request = (context, values, checkDuplicates = true) => {
        const output = call(context, spec.request, {form: values});
        if (!multiple) return output;
        if (spec.resultField || spec.outputSource || !Array.isArray(spec.identity)) return invalidGroup;
        return requestGroup(output, spec.identity, checkDuplicates);
    };
    const messages = spec.messages;
    function matches(input, values, candidate = request(input.context, values, false)) {
        return candidate && candidate !== invalidGroup && values[spec.record] === input.record
            && (!input.reader || protectedDataSourceEpoch(input.reader) === input.readerEpoch)
            && (!(browserProbe || reuseVerified) || equal(input.authorization, authorization(input.context)))
            && (multiple
                ? generation(input.context) === input.generation
                    && equal(candidate.identity, input.request.identity)
                : spec.identity.every(field => candidate[field] === input.request[field]));
    }
    const status = entry => entry?.outcome?.status || (entry?.status === 'pending' ? 'pending' : 'required');
    function publish(context, entry) {
        const outcome = entry?.outcome;
        const signal = context.signals.windowForm;
        signal.value = {...signal.peek(), [spec.state + 'Status']: status(entry),
            [spec.state + 'Warnings']: outcome?.warnings?.join(' ') || '',
            [spec.state + 'Errors']: outcome?.errors?.join(' ') || '',
            [spec.state + 'NeedsConfirmation']: !!(outcome?.confirmationRequired && !outcome.acknowledged)};
        if (spec.changed) call(context, spec.changed);
    }
    async function review({context}) {
        const entry = receipt.read(context);
        if (!entry?.outcome?.confirmationRequired || entry.outcome.acknowledged) return false;
        async function confirm() {
            try {
                if (multiple && !entry.current()) return false;
                const owner = entry.context;
                const result = await owner.handlers.window.openDialog({context: owner, execution: {args: [spec.dialog, {awaitResult: true}]}});
                if (result?.acknowledged !== true || !entry.current() || entry.outcome.status !== 'warning') return false;
                entry.outcome.acknowledged = true;
                publish(owner, entry);
                return true;
            } catch (_) { return false; }
        }
        if (!multiple) return confirm();
        if (!entry.review) {
            entry.reviewOpen = true;
            entry.review = Promise.resolve().then(confirm).finally(() => { entry.reviewOpen = false; });
        }
        return entry.review;
    }
    const receipt = createFieldVerification(windowId, {key: spec.state, editor: binding, matches, joinPending: true, retainCancellation: multiple,
        onChange: publish, onSettled(context, entry) {
            if (entry.status === 'failed') {
                const cancelled = multiple && (entry.error?.name === 'AbortError' || entry.error?.code === 'request_superseded');
                const failed = browserProbe ? reachabilityFailure(entry.error, messages.failed) : messages.failed;
                entry.outcome = {status: 'error', errors: [cancelled ? (messages.cancelled || 'Verification cancelled.') : failed]};
            } else {
                entry.outcome = entry.result;
                if (!multiple && spec.resultField && Object.hasOwn(entry.outcome, 'fieldValue')) {
                    const target = binding(context);
                    const values = {...form(context), [spec.resultField]: entry.outcome.fieldValue};
                    const handler = target.handlers.dataSource;
                    if (target.signals.formStatus?.peek?.()?.dirty === false && handler.setFormData) handler.setFormData({values});
                    else if (handler.setEditedFormData) handler.setEditedFormData({values});
                    else target.signals.form.value = values;
                }
            }
            publish(context, entry);
            if (entry.outcome.confirmationRequired) void review({context});
        }
    });
    async function verify({context, propagateCancellation = false}) {
        if (spec.prepare && call(context, spec.prepare) === false) return false;
        const snapshot = form(context);
        const input = request(context, snapshot);
        if (!input || input === invalidGroup) return false;
        if (multiple || reuseVerified) {
            const previous = receipt.read(context);
            if ((previous?.reviewOpen || (reuseVerified && previous?.outcome?.status === 'verified'))
                && matches(previous.input, snapshot, input)) return true;
        }
        const owner = {context, request: input, record: snapshot[spec.record]};
        if (browserProbe || reuseVerified) owner.authorization = authorization(context);
        if (multiple) owner.generation = generation(context);
        const entry = await receipt.run(context, owner, async ({current, signal}) => {
            const reader = context.Context(spec.reader);
            const fetch = reader?.handlers?.dataSource?.fetchRecords;
            if (typeof fetch !== 'function') throw new Error('Verification service is unavailable');
            if (multiple || reuseVerified || browserProbe) {
                owner.reader = reader?.identity?.dataSourceId;
                owner.readerEpoch = protectedDataSourceEpoch(owner.reader);
            }
            if (browserProbe && await browserReached(input[browserProbe.urlField], browserProbe.timeoutMs ?? 1000, signal)) {
                return {status: 'verified'};
            }
            function probe(request) {
                const retry = Object.hasOwn(retries, request[spec.retryBy]) ? retries[request[spec.retryBy]] : 1;
                return runVerificationProbe(async () => {
                    const response = await fetch({parameters: {[spec.parameter]: request}, signal});
                    if (multiple && !current()) return null;
                    const result = call(context, spec.result, {response, request});
                    if (multiple && !['verified', 'warning', 'error'].includes(result?.status)) {
                        throw new Error('Invalid verification decision');
                    }
                    return result;
                }, {current, signal, attempts: retry, delay: spec.delay, accept: result => result.accept});
            }
            if (!multiple) return probe(input);
            const results = [];
            for (const request of input.requests) {
                const result = await probe(request);
                if (!result) return null;
                results.push(result);
            }
            return groupOutcome(results, messages.invalid || messages.failed);
        });
        if (multiple && propagateCancellation && entry?.current() && entry.status === 'failed' &&
            (entry.error?.name === 'AbortError' || entry.error?.code === 'request_superseded')) {
            throw entry.error;
        }
        return !!entry?.current() && entry.status === 'complete' && entry.outcome.status !== 'error';
    }
    return {
        verify, review,
        invalidate({context}) { receipt.invalidate(context); return true; },
        validate({context, values = form(context)}) {
            const candidate = request(context, values);
            if (!candidate) return '';
            if (candidate === invalidGroup) return messages.invalid || messages.required;
            const entry = receipt.read(context);
            const outcome = entry?.outcome;
            if (entry && matches(entry.input, values, multiple ? candidate : undefined)) {
                if (entry.status === 'pending') return messages.pending;
                if (outcome?.status === 'error') return outcome.errors.join(' ') || messages.invalid;
                if (outcome?.confirmationRequired && !outcome.acknowledged) return messages.confirm;
                if (['verified', 'warning'].includes(outcome?.status)
                    && context.signals.windowForm.peek()[spec.state + 'Status'] === outcome.status) return '';
            }
            return messages.required;
        },
        output({context, record, source}) {
            if (multiple) return;
            const entry = receipt.read(context);
            if (!entry || entry.input.request[spec.outputSource] !== source) return;
            if (entry.input.record === record) return entry.outcome?.fieldValue;
            if (typeof record === 'number' && typeof entry.input.record === 'string' && entry.input.record.trim() && Number(entry.input.record) === record) return entry.outcome?.fieldValue;
        },
        load({context}) {
            setTimeout(() => {
                const values = form(context);
                const entry = receipt.read(context);
                if (!spec.loadWhen.some(field => values[field])) return receipt.invalidate(context);
                if (['verified', 'warning', 'pending'].includes(status(entry))) return publish(context, entry);
                void verify({context});
            }, 0);
        }
    };
}

export function createConfiguredVerification(windowId) {
    const prepared = new WeakMap();
    return (operation, input) => {
        const key = input.key || input.execution?.args?.[0];
        const fields = input.context.metadata?.resourceModels?.fieldVerification?.fields;
        const spec = fields && Object.hasOwn(fields, key) && fields[key]?.default;
        if (!spec) return operation === 'validate' ? 'Verification is unavailable.' : false;
        if (!prepared.has(spec)) prepared.set(spec, operations(windowId, spec));
        return prepared.get(spec)[operation](input);
    };
}
