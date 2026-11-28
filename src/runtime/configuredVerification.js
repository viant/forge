import {createFieldVerification, runVerificationProbe} from './fieldVerification.js';

function operations(windowId, spec) {
    const binding = context => context.identity?.dataSourceRef === spec.form ? context : context.Context(spec.form);
    const form = context => binding(context)?.signals?.form?.peek?.() || {};
    const call = (context, name, input) => context.lookupHandler(name)({...input, context});
    const request = (context, values) => call(context, spec.request, {form: values});
    const messages = spec.messages;
    const matches = (input, values) => {
        const candidate = request(input.context, values);
        return candidate && values[spec.record] === input.record
            && spec.identity.every(field => candidate[field] === input.request[field]);
    };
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
        try {
            const owner = entry.context;
            const result = await owner.handlers.window.openDialog({context: owner, execution: {args: [spec.dialog, {awaitResult: true}]}});
            if (result?.acknowledged !== true || !entry.current() || entry.outcome.status !== 'warning') return false;
            entry.outcome.acknowledged = true;
            publish(owner, entry);
            return true;
        } catch (_) { return false; }
    }
    const receipt = createFieldVerification(windowId, {key: spec.state, editor: binding, matches, joinPending: true,
        onChange: publish, onSettled(context, entry) {
            if (entry.status === 'failed') {
                entry.outcome = {status: 'error', errors: [messages.failed]};
            } else {
                entry.outcome = entry.result;
                if (spec.resultField && Object.hasOwn(entry.outcome, 'fieldValue')) {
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
    async function verify({context}) {
        if (spec.prepare && call(context, spec.prepare) === false) return false;
        const snapshot = form(context);
        const input = request(context, snapshot);
        if (!input) return false;
        const retry = Object.hasOwn(spec.retries, input[spec.retryBy]) ? spec.retries[input[spec.retryBy]] : 1;
        const entry = await receipt.run(context, {context, request: input, record: snapshot[spec.record]}, ({current, signal}) => {
            const fetch = context.Context(spec.reader)?.handlers?.dataSource?.fetchRecords;
            if (typeof fetch !== 'function') throw new Error('Verification service is unavailable');
            return runVerificationProbe(async () => {
                const response = await fetch({parameters: {[spec.parameter]: input}, signal});
                return call(context, spec.result, {response, request: input});
            }, {current, signal, attempts: retry, delay: spec.delay, accept: result => result.accept});
        });
        return !!entry?.current() && entry.status === 'complete' && entry.outcome.status !== 'error';
    }
    return {
        verify, review,
        invalidate({context}) { receipt.invalidate(context); return true; },
        validate({context, values = form(context)}) {
            if (!request(context, values)) return '';
            const entry = receipt.read(context);
            const outcome = entry?.outcome;
            if (entry && matches(entry.input, values)) {
                if (entry.status === 'pending') return messages.pending;
                if (outcome?.status === 'error') return outcome.errors.join(' ') || messages.invalid;
                if (outcome?.confirmationRequired && !outcome.acknowledged) return messages.confirm;
                if (['verified', 'warning'].includes(outcome?.status)
                    && context.signals.windowForm.peek()[spec.state + 'Status'] === outcome.status) return '';
            }
            return messages.required;
        },
        output({context, record, source}) {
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
