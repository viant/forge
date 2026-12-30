import equal from 'fast-deep-equal';
import {resolveSelectorParts, assertSafeAssignmentPath} from '../../utils/selector.js';
import {snapshotResourceValue} from './resourceModel.js';

// These indexes contain only immutable metadata. Live values belong to one presentation.
const dialogPlans = new WeakMap();
const matchPlans = new WeakMap();
const reviewKey = Symbol('dialog reviewed scope');

function selectorParts(value) {
    if (typeof value !== 'string' || /[:/\[\]]/.test(value)) return null;
    const parts = value.split('.');
    if (parts.some(part => !part || part.trim() !== part)) return null;
    assertSafeAssignmentPath(value);
    return parts;
}

function planFor(matches) {
    if (!Array.isArray(matches) || !matches.length) return null;
    if (matchPlans.has(matches)) return matchPlans.get(matches);
    let plan = null;
    try {
        const fields = matches.map(({parameter, source, field, dataSourceRef}) => {
            const argument = selectorParts(parameter), path = selectorParts(field);
            const validSource = source === 'windowForm' ? !dataSourceRef
                : Boolean(dataSourceRef) && (['collection', 'selection', 'metrics'].includes(source)
                    || (source === 'formStatus' && field === 'dirty'));
            return validSource && argument && path ? {parameter, argument, path, source, dataSourceRef} : null;
        });
        if (fields.every(Boolean)) plan = {fields, key: JSON.stringify(fields)};
    } catch {
        // Invalid external metadata has no review evidence. Other dialogs remain usable.
    }
    matchPlans.set(matches, plan);
    return plan;
}

function plansFor(dialogs) {
    if (dialogPlans.has(dialogs)) return dialogPlans.get(dialogs);
    const byId = new Map();
    for (const dialog of dialogs) {
        const commands = (Array.isArray(dialog?.actions) ? dialog.actions : []).map(action => planFor(action?.mutationCommand?.reviewedScope)).filter(Boolean);
        const addReceipt = command => {
            const plan = command?.settledFormPatchSource === 'receipt' && planFor(command.reviewedScope);
            if (plan) commands.push(plan);
        };
        const visit = container => {
            addReceipt(container?.mutationCommand);
            addReceipt(container?.uploadCollection?.upload);
            if (Array.isArray(container?.containers)) container.containers.forEach(visit);
        };
        visit(dialog?.content);
        if (commands.length) byId.set(dialog.id, commands);
    }
    dialogPlans.set(dialogs, byId);
    return byId;
}

function principal(context) {
    const live = context?.signals?.authorization;
    return (live ? live.peek() : context?.authorization)?.principal;
}

export function captureDialogReview(context, dialogId, parameters, props, selectionCurrent) {
    const dialogs = context?.metadata?.dialogs;
    if (!Array.isArray(dialogs)) return;
    const plans = plansFor(dialogs).get(dialogId);
    if (!plans) return;
    captureReview(context, plans, parameters, props, selectionCurrent);
}

// Unlike event bindings, a reviewed callback cannot select a built-in or
// traverse a prototype. Resolve the export on the original action owner.
export function reviewedAction(context, name) {
    if (typeof name !== 'string' || !name.trim() || name.trim() !== name || !name.includes('.')) return null;
    let exported = context?.actions;
    for (const key of name.split('.')) {
        if (!key || !exported || !Object.hasOwn(exported, key)) return null;
        exported = exported[key];
    }
    return typeof exported === 'function' ? exported : null;
}

export function captureWindowReview(context, matches, parameters) {
    const plan = planFor(matches);
    if (!plan) return null;
    const evidence = {};
    captureReview(context, [plan], parameters, evidence);
    return reviewedScopeCurrent(context, matches, evidence) ? evidence : null;
}

function captureReview(context, plans, parameters, props, selectionCurrent) {
    const actor = principal(context);
    if (typeof actor?.subject !== 'string' || !actor.subject.trim()) return;
    const values = new Map(), keys = new Set();
    for (const {key, fields} of plans) {
        keys.add(key);
        for (const {parameter, argument} of fields) {
            if (!values.has(parameter)) values.set(parameter, snapshotResourceValue(resolveSelectorParts(parameters, argument, true)));
        }
    }
    // Unlike launch args used for form binding, this evidence is neither mutable by
    // a draft nor carried through persistence and restoration.
    Object.defineProperty(props, reviewKey, {value: {
        values, keys, selectionCurrent, subject: actor.subject, issuer: actor.issuer ?? null, tenantId: actor.tenantId ?? null,
    }});
}

function usable(value) {
    return value != null && (typeof value !== 'string' || value.trim().length > 0);
}

export function reviewedActorCurrent(context, props) {
    const review = props?.[reviewKey], actor = principal(context);
    return Boolean(review && actor?.subject === review.subject && (actor.issuer ?? null) === review.issuer &&
        (actor.tenantId ?? null) === review.tenantId);
}

function reviewedSignal(context, {dataSourceRef, source}) {
    const owner = dataSourceRef ? context.Context?.(dataSourceRef) : context;
    return owner?.signals?.[source];
}

export function reviewedScopeSignals(context, matches) {
    return planFor(matches)?.fields.map(field => reviewedSignal(context, field)) || [];
}

export function reviewedScopeCurrent(context, matches, props) {
    const review = props?.[reviewKey], plan = planFor(matches);
    if (!plan || !review?.keys.has(plan.key)) return false;
    const current = reviewedActorCurrent(context, props) && review.selectionCurrent?.() !== false &&
        plan.fields.every(field => {
            const value = resolveSelectorParts(reviewedSignal(context, field)?.peek?.(), field.path, true);
            const original = review.values.get(field.parameter);
            return usable(original) && usable(value) && equal(original, value);
        });
    if (!current) review.keys.delete(plan.key);
    return current;
}

// Pending feedback belongs to the presentation that set it. Release before closing,
// while that presentation still owns its state, and never late-patch a replacement.
export function trackReviewedPending(context, props, pending) {
    const review = props?.[reviewKey], signal = context.signals?.windowForm;
    if (!review || !signal || !pending) return null;
    const prior = signal.peek() || {};
    const fields = Object.entries(pending || {})
        .filter(([field, value]) => !Object.hasOwn(prior, field) || !equal(value, prior[field]))
        .map(([field, value]) => ({field, value, existed:Object.hasOwn(prior, field), previous:snapshotResourceValue(prior[field])}));
    if (!fields.length) return null;
    review.pending ??= new Set();
    const disarm = () => review.pending.delete(release);
    const release = () => {
        if (!disarm()) return;
        const live = signal.peek() || {}, sameActor = reviewedActorCurrent(context, props);
        let patch;
        for (const {field, value, existed, previous} of fields) {
            if (!Object.hasOwn(live, field) || !equal(live[field], value)) continue;
            patch ??= {...live};
            if (sameActor && existed) patch[field] = previous;
            else delete patch[field];
        }
        if (patch) signal.value = patch;
    };
    review.pending.add(release);
    return {disarm, release};
}

export function releaseReviewedPending(props) {
    const pending = props?.[reviewKey]?.pending;
    if (pending?.size) Array.from(pending).reverse().forEach(release => release());
}

export function armReviewedRefresh(props, action, source, refresh) {
    const review = props?.[reviewKey];
    if (!review) return;
    review.refreshes ??= new Map();
    if (!review.refreshes.has(action)) review.refreshes.set(action, new Map());
    review.refreshes.get(action).set(source, refresh);
}

export function takeReviewedRefreshes(props, action) {
    const review = props?.[reviewKey];
    const refreshes = review?.refreshes?.get(action);
    if (review) delete review.refreshes;
    return refreshes?.values() ?? [];
}
