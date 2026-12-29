import equal from 'fast-deep-equal';
import {snapshotResourceValue} from '../components/primitives/resourceModel.js';
import {createConfiguredVerification} from '../runtime/configuredVerification.js';
import {createFieldVerification, runVerificationProbe} from '../runtime/fieldVerification.js';
// useGenericDataSourceHandlers.js
import {
    activeWindows, findMetadataSignal, protectedWindowEpoch,
    addWindow, removeWindow,
    findInputSignal, findSelectionSignal, getDialogSignal, getFormSignal, getViewSignal,
} from "../core/store/signals.js";
import { getWindowContext } from "../core/context/registry.js";
import { resolveSelector } from "../utils/selector.js";
import { resolveParameters } from './parameters.js';
import {captureDialogReview, captureWindowReview, reviewedScopeCurrent, reviewedScopeSignals, releaseReviewedPending, takeReviewedRefreshes} from '../components/primitives/reviewedScope.js';
import { resolveScopedWindowKey, scopedWindowProviderIdentity } from '../utils/windowResourceKey.js';
import {buildStandaloneDashboardDocument, downloadDashboardHtml} from "../core/ui/dashboardExport.js";
import {getBusSignal, getDashboardFilterSignal, getDashboardSelectionSignal} from "../core/store/signals.js";
import {buildDashboardDefaultFilters, setDashboardSelectionState} from "../components/dashboard/dashboardUtils.js";
import {sendBusMessage} from "../core/bus.js";
import {openPreparedDialog} from '../components/primitives/prepareSelection.js';
import {openOwnedForm} from '../core/ui/ownedForm.js';
import {beginPrivateResult, showPrivateResult, clearPrivateResult} from '../core/ui/privateResult.js';

const openViewDialog = (dialogSignal, props) => {
    dialogSignal.value = {...dialogSignal.peek(), open: true, props};
}

const dialogArgs = (dialogSignal) => {
    return dialogSignal.peek().args || {};
}


const closeViewDialog = (dialogSignal) => {
    const props = dialogSignal.peek()?.props;
    releaseReviewedPending(props);
    takeReviewedRefreshes(props);
    dialogSignal.value = {...dialogSignal.peek(), open: false};
}

const dialogResult = (status, reason) => ({ status, canceled: status !== 'committed', reason });

function restoreDialogFocus(entry) {
    const target = entry?.returnFocusElement;
    if (!target || typeof target.focus !== 'function') return;
    const restore = () => {
        try {
            if (target.isConnected !== false) target.focus();
        } catch (_) {}
    };
    setTimeout(restore, 0);
}

function settlePendingDialog(dialogKey, result) {
    const entry = pendingDialogResolvers.get(dialogKey);
    if (!entry) return false;
    pendingDialogResolvers.delete(dialogKey);
    if (entry.resolve) entry.resolve(result);
    restoreDialogFocus(entry);
    return true;
}

function cancelDialogsOwnedByWindow(windowId, reason = 'owner_destroyed') {
    const prefix = `${windowId}Dialog`;
    for (const dialogKey of Array.from(pendingDialogResolvers.keys())) {
        if (dialogKey.startsWith(prefix)) {
            settlePendingDialog(dialogKey, dialogResult('canceled', reason));
        }
    }
}


export function useDialogHandlers(windowId, dialogId) {
    const getDialogId = () => {
        return `${windowId}Dialog${dialogId}`;
    }

    const close = () => {
        const dialogKey = getDialogId(dialogId);
        const dialogSignal = getDialogSignal(dialogKey)
        settlePendingDialog(dialogKey, dialogResult('canceled', 'closed'));
        closeViewDialog(dialogSignal)
    }

    const commit = (props = {}) => {
        let { payload } = props;
        const dialogKey = getDialogId(dialogId);
        const entry = pendingDialogResolvers.get(dialogKey);
        const multipleLookup = entry?.options?.multiple === true && entry.options.selectionOnly === true;

        // Prefer an explicit context passed by the caller (dialog dataSource
        // context). Fallback to the window's default DS context.
        let selectionCtx = props && props.context ? props.context : null;
        if (!selectionCtx) {
            try {
                const dialogCtxBase = getWindowContext(windowId);
                if (dialogCtxBase) {
                    selectionCtx = dialogCtxBase.Context(dialogCtxBase.identity.dataSourceRef);
                }
            } catch (_) {
                // ignore – fallback unavailable
            }
        }

        // If no explicit payload, try to derive from current selection – mirrors
        // behaviour implemented for commitWindow so dialogs can simply return
        // the selected row without extra wiring.
        if (
            (multipleLookup ? !Object.hasOwn(props, 'payload') :
                (!payload || (Array.isArray(payload) ? payload.length === 0 : Object.keys(payload).length === 0))) &&
            selectionCtx?.handlers?.dataSource?.getSelection
        ) {
            try {
                const sel = selectionCtx.handlers.dataSource.getSelection();
                if (sel && (sel.selected || sel.selection)) {
                    payload = multipleLookup ? sel.selection : sel.selected ?? sel.selection ?? sel;
                }
            } catch (e) {
                console.warn('commitDialog: failed to derive payload from selection', e);
            }
        }

        const inlineHost = getDialogSignal(dialogKey).peek()?.props?.inlineHost;
        if (inlineHost?.captureSelection?.(payload)) return;

        if (entry) {
            const { resolve, outbound = [], caller } = entry;

            if (!multipleLookup && caller && outbound.length > 0) {
                try {
                    const callerCtxBase = getWindowContext(caller.windowId);
                    if (callerCtxBase) {
                        const callerCtx = callerCtxBase.Context(caller.dataSourceRef);

                        const parseStore = (str) => {
                            const [dsRaw, storeRaw] = str.split(':');
                            let store = storeRaw;
                            if (store === 'query') store = 'input.query';
                            if (store === 'path') store = 'input.path';
                            if (store === 'headers') store = 'input.headers';
                            if (store === 'body') store = 'input.body';
                            const ds = dsRaw || caller.dataSourceRef;
                            return { ds, store };
                        };

                        outbound.forEach((row) => {
                            const val = resolveSelector(payload, row.location || row.name);
                            const { ds, store } = parseStore(row.to);
                            const targetCtx = ds === caller.dataSourceRef ? callerCtx : callerCtxBase.Context(ds);

                            switch (store) {
                                case 'form':
                                    targetCtx.handlers.dataSource.setFormField({ item: { id: row.name, bindingPath: row.name }, value: val });
                                    break;
                                case 'filter':
                                    targetCtx.handlers.dataSource.setFilterValue({ item: { id: row.name, bindingPath: row.name }, value: val });
                                    break;
                                case 'selection':
                                    targetCtx.handlers.dataSource.setSelected({ selected: val });
                                    break;
                                case 'metrics':
                                    targetCtx.signals.metrics.value = {
                                        ...targetCtx.signals.metrics.peek(),
                                        [row.name]: val,
                                    };
                                    break;
                                case 'input.query':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        query: { ...(targetCtx.signals.input.peek().query || {}), [row.name]: val },
                                    };
                                    break;
                                case 'input.headers':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        headers: { ...(targetCtx.signals.input.peek().headers || {}), [row.name]: val },
                                    };
                                    break;
                                case 'input.body':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        body: { ...(targetCtx.signals.input.peek().body || {}), [row.name]: val },
                                    };
                                    break;
                                case 'input.path':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        path: { ...(targetCtx.signals.input.peek().path || {}), [row.name]: val },
                                    };
                                    break;
                                default:
                                    console.warn('commitDialog: unsupported store', store);
                            }
                        });
                    }
                } catch (e) {
                    console.error('commitDialog outbound processing error', e);
                }
            }

            if (resolve) resolve(payload);
            pendingDialogResolvers.delete(dialogKey);
            restoreDialogFocus(entry);
        }
        // close dialog after commit
        close();
    }

    const callerArgs = () => {
        const dialogSignal = getDialogSignal(getDialogId(dialogId))
        return dialogArgs(dialogSignal)
    }
    const callerProps = () => {
        const dialogSignal = getDialogSignal(getDialogId(dialogId))
        return dialogSignal.peek()?.props || {}
    }
    const isOpen = () => {
        const dialogSignal = getDialogSignal(getDialogId(dialogId))
        return dialogSignal.value?.open || false
    }

    return {
        isOpen,
        callerArgs,
        callerProps,
        close,
        commit
    }

}


// Global map of pending dialog resolvers.  Keyed by dialog signal id.
const pendingDialogResolvers  = new Map();
const pendingWindowResolvers  = new Map();
const namedReturn = Symbol('window result');

// Only the opener can name a result action. It is bound once to the
// originating datasource and never looked up from a child-supplied payload.
function windowReturn(context, ownerId, target) {
    const {onResult, parameters} = target;
    const reviewedScope = target.reviewedScope === undefined ? undefined : cloneNavigationValue(target.reviewedScope);
    if (typeof onResult !== 'string' || !onResult.trim() || target.awaitResult === true ||
        target.outbound != null || !onResult.includes('.') || typeof target.windowKey !== 'string' || !target.windowKey.trim() ||
        context?.identity?.windowId !== ownerId) return null;
    const parent = getWindowContext(ownerId);
    if (!parent || !activeWindows.peek().some(item => item.windowId === ownerId)) return null;
    const action = context.lookupHandler?.(onResult);
    if (typeof action !== 'function') return null;
    // lookupHandler can also resolve built-ins. A return may only invoke an
    // exported action of the original window, never an inherited method.
    let exported = context.actions;
    for (const key of onResult.split('.')) {
        if (!key || !exported || !Object.hasOwn(exported, key)) return null;
        exported = exported[key];
    }
    if (exported !== action) return null;
    const review = reviewedScope === undefined ? undefined : captureWindowReview(context, reviewedScope, parameters);
    if (review === null) return null;
    const epoch = protectedWindowEpoch(ownerId);
    const metadata = findMetadataSignal(ownerId);
    const revision = metadata?.peek();
    const authority = context.signals?.authorization;
    const actor = authority?.peek();
    const staticAuthority = authority ? null : snapshotResourceValue(context.authorization);
    const selection = context.signals?.selection;
    const selected = selection?.peek();
    const watched = new Set([metadata, authority, selection, ...(review ? reviewedScopeSignals(context, reviewedScope) : [])]);
    const releases = [];
    let invalid = false;
    const current = () => !invalid && getWindowContext(ownerId) === parent && protectedWindowEpoch(ownerId) === epoch &&
        metadata?.peek() === revision && equal(selected, selection?.peek()) &&
        (authority ? authority.peek() === actor : equal(staticAuthority, context.authorization)) &&
        (!review || reviewedScopeCurrent(context, reviewedScope, review));
    function dispose() {
        invalid = true;
        for (const release of releases.splice(0)) release();
    }
    for (const signal of watched) {
        if (signal?.subscribe) releases.push(signal.subscribe(() => { if (!current()) dispose(); }));
    }
    return {
        dispose,
        settle(result) {
            if (!current() || !activeWindows.peek().some(item => item.windowId === ownerId)) return dispose();
            dispose();
            const report = () => console.error('Window result action failed', {windowId:ownerId, action:onResult});
            try {
                const returned = action({context, result});
                if (returned?.then) Promise.resolve(returned).catch(report);
            } catch { report(); }
        },
    };
}

export function failWindowResult(id) {
    const entry = pendingWindowResolvers.get(id);
    if (!entry?.returnAction) return;
    pendingWindowResolvers.delete(id);
    removeWindow(id);
    entry.returnAction.settle({status:'canceled', canceled:true, reason:'load_failed'});
}

// Frame closes and authorization/session cleanup remove windows directly,
// without passing through commitWindow. Settle their awaiters as cancellations
// so callers can release suspended work and do not retain abandoned contexts.
activeWindows.subscribe(windows => {
    const live = new Set((windows || []).map(window => window.windowId));
    for (const [id, entry] of pendingWindowResolvers) {
        if (entry.returnAction && !live.has(entry.caller.windowId)) {
            pendingWindowResolvers.delete(id);
            entry.returnAction.dispose();
            continue;
        }
        if (live.has(id)) continue;
        pendingWindowResolvers.delete(id);
        cancelDialogsOwnedByWindow(id);
        const result = {status:'canceled', canceled:true, reason:'window_closed'};
        if (entry.returnAction) entry.returnAction.settle(result);
        else entry.resolve?.(result);
    }
});

function cloneNavigationValue(value) {
    if (value == null) return value;
    try {
        return JSON.parse(JSON.stringify(value));
    } catch (_) {
        return value;
    }
}

export function snapshotWorkspaceNavigationWindow(windowState = null) {
    const windowId = String(windowState?.windowId || '').trim();
    const windowKey = String(windowState?.windowKey || '').trim();
    if (!windowId || !windowKey) return null;
    const metadata = getWindowContext(windowId)?.metadata || {};
    const dataSourceState = {};
    for (const dataSourceRef of Object.keys(metadata?.dataSource || {})) {
        const dataSourceId = `${windowId}DS${dataSourceRef}`;
        const input = findInputSignal(dataSourceId)?.peek?.();
        const selection = findSelectionSignal(dataSourceId)?.peek?.();
        if (input !== undefined || selection !== undefined) {
            dataSourceState[dataSourceRef] = {
                input: cloneNavigationValue(input),
                selection: cloneNavigationValue(selection),
            };
        }
    }
    return {
        windowId,
        windowKey,
        windowTitle: String(windowState?.windowTitle || windowKey).trim() || windowKey,
        windowData: cloneNavigationValue(windowState?.windowData),
        conversationId: String(windowState?.conversationId || '').trim() || undefined,
        parentKey: String(windowState?.parentKey || '').trim() || undefined,
        presentation: String(windowState?.presentation || '').trim() || undefined,
        region: String(windowState?.region || '').trim() || undefined,
        workspaceSharePct: windowState?.workspaceSharePct,
        workspaceMinHeight: windowState?.workspaceMinHeight,
        workspaceCollapsed: windowState?.workspaceCollapsed === true,
        inTab: windowState?.inTab !== false,
        parameters: cloneNavigationValue(windowState?.parameters || {}),
        navigation: cloneNavigationValue(windowState?.navigation),
        workspaceObject: cloneNavigationValue(windowState?.workspaceObject),
        mcpUI: cloneNavigationValue(windowState?.mcpUI),
        windowForm: cloneNavigationValue(getFormSignal(`${windowId}:windowForm`).peek?.() || {}),
        viewState: cloneNavigationValue(getViewSignal(windowId).peek?.() || {}),
        dataSourceState,
    };
}

function sameWorkspaceNavigationTarget(currentWindow = null, target = null) {
    if (String(currentWindow?.windowKey || '').trim() !== String(target?.windowKey || '').trim()) return false;
    try {
        return JSON.stringify(currentWindow?.parameters || {}) === JSON.stringify(target?.parameters || {});
    } catch (_) {
        return currentWindow?.parameters === target?.parameters;
    }
}

export function buildWorkspaceNavigationTrail(currentWindow = null, target = null) {
    if (Array.isArray(target?.navigationTrail)) {
        return target.navigationTrail.map((entry) => cloneNavigationValue(entry)).filter(Boolean);
    }
    const existing = Array.isArray(currentWindow?.navigationTrail)
        ? currentWindow.navigationTrail.map((entry) => cloneNavigationValue(entry)).filter(Boolean)
        : [];
    if (!currentWindow || sameWorkspaceNavigationTarget(currentWindow, target)) return existing;
    const snapshot = snapshotWorkspaceNavigationWindow(currentWindow);
    if (!snapshot) return existing;
    const last = existing[existing.length - 1];
    if (last?.windowId === snapshot.windowId) return existing;
    return [...existing, snapshot];
}

export function useWindowHandlers(windowId) {
    const windowScopeAtCreation = activeWindows.peek().find(entry => entry.windowId === windowId)?.windowScopeId;

    const inTab = true;
    const getDialogId = (id) => `${windowId}Dialog${id}`;
    const openWindow = (props = {}) => {
        const { execution = {}, parameters = {} } = props; // parameters = legacy map
        const parameterDefinitions = Array.isArray(execution.parameters) ? execution.parameters : [];


        const rawArgs = [...(execution.args || [])];

        let options = {};
        if (rawArgs.length > 0 && typeof rawArgs[rawArgs.length - 1] === 'object') {
            const maybe = rawArgs[rawArgs.length - 1];
            if (maybe && (
                maybe.awaitResult !== undefined
                || maybe.parameters
                || maybe.newInstance !== undefined
                || maybe.autoIndexTitle !== undefined
                || maybe.modal !== undefined
                || maybe.size !== undefined
                || maybe.width !== undefined
                || maybe.height !== undefined
                || maybe.footer !== undefined
                || maybe.presentation !== undefined
                || maybe.region !== undefined
                || maybe.conversationId !== undefined
                || maybe.replaceHostedRegion !== undefined
                || maybe.parentKey !== undefined
                || maybe.workspaceSharePct !== undefined
                || maybe.workspaceMinHeight !== undefined
                || maybe.workspaceCollapsed !== undefined
                || maybe.resourceRef !== undefined
                || maybe.linkedRevision !== undefined
                || maybe.providerIdentity !== undefined
                || maybe.pickerDialogId !== undefined
                || maybe.pickerRoot !== undefined
                || maybe.identityParameters !== undefined
                || maybe.navigation !== undefined
                || maybe.navigationTrail !== undefined
                || maybe.chipName !== undefined
                || maybe.chipIcon !== undefined
            )) {
                options = rawArgs.pop();
            }
        }

        const requestedWindowKey = rawArgs[0];
        const windowTitle = rawArgs[1] ?? '';
        const windowData  = rawArgs.length > 2 ? rawArgs[2] : '';
        const inTabOverride = rawArgs.length > 3 ? rawArgs[3] : inTab;

        const paramDefs = Array.isArray(options.parameters)
            ? options.parameters
            : parameterDefinitions;

        // Separate outbound rows (from param definitions)
        const outbound = paramDefs.filter((p) => {
            if (p.direction === 'out') return true;
            if (p.output === true) return true;
            if (typeof p.from === 'string' && p.from.endsWith(':output')) return true;
            return false;
        });

        // Resolve inbound parameters (seed initial DS inputs before mount)
        let inboundParams = {};
        try {
            const callerBase = getWindowContext(windowId);
            const callerRef = props.context?.identity?.dataSourceRef || (callerBase?.identity?.dataSourceRef);
            const callerCtx = callerBase ? callerBase.Context(callerRef) : null;
            if (callerCtx) {
                const resolved = resolveParameters(paramDefs || [], callerCtx) || {};
                inboundParams = resolved.inbound || resolved; // support both shapes
            }
        } catch (e) {
            console.warn('[openWindow] resolveParameters error', e);
        }

        // Prefer explicit parameters passed by caller; otherwise use inbound
        const initialParameters = (parameters && Object.keys(parameters).length > 0)
            ? parameters
            : inboundParams;

        // If modal requested, force floating overlay
        const modal = options && options.modal === true;
        const sizeOpt = options && (options.size || {});
        const widthOpt = options && options.width;
        const heightOpt = options && options.height;
        const size = sizeOpt || ((widthOpt || heightOpt) ? { width: widthOpt, height: heightOpt } : undefined);
        const effectiveInTab = modal ? false : inTabOverride;

        const activeOwnerWindow = activeWindows.peek().find(entry => entry.windowId === windowId);
        const ownerWindow = activeOwnerWindow || props.context?.windowState || getWindowContext(windowId)?.windowState;
        const sourceResource = getWindowContext(windowId)?.metadata?.resource;
        const ownerURI = sourceResource?.uri || ownerWindow?.windowKey;
        const windowKey = resolveScopedWindowKey(requestedWindowKey, ownerURI);
        console.debug('[window.open][owner]', JSON.stringify({ownerFound:!!activeOwnerWindow,scopedAtCreation:!!windowScopeAtCreation,scopedContext:!!ownerWindow?.windowScopeId,picker:!!options.pickerDialogId,canonicalRef:!!options.resourceRef?.uri}));
        // A late callback from a disposed scoped owner cannot recreate leaked windows.
        if ((windowScopeAtCreation || ownerWindow?.windowScopeId) && !activeOwnerWindow) return undefined;
        // An association picker can outlive a hosted tab switch. Close only
        // the same presentation, after the destination has been registered.
        const origin = props.closeDialogOnOpen ? getDialogSignal(getDialogId(props.closeDialogOnOpen)) : null;
        const presentation = origin?.peek();
        const winObj = addWindow(
            windowTitle,
            options.parentKey !== undefined ? options.parentKey : windowId,
            windowKey,
            windowData,
            effectiveInTab,
            initialParameters,
            {
                windowScopeId: ownerWindow?.windowScopeId,
                modal,
                size,
                footer: options.footer,
                newInstance: options.newInstance === true,
                autoIndexTitle: options.autoIndexTitle === true,
                presentation: options.presentation,
                region: options.region,
                conversationId: options.conversationId,
                replaceHostedRegion: options.replaceHostedRegion,
                replaceHostedWindowId: options.replaceHostedWindowId,
                parentKey: options.parentKey,
                workspaceSharePct: options.workspaceSharePct,
                workspaceMinHeight: options.workspaceMinHeight,
                navigation: options.navigation,
                navigationTrail: options.navigationTrail,
                workspaceCollapsed: options.workspaceCollapsed,
                identityParameters: options.identityParameters,
                resourceRef: options.resourceRef,
                linkedRevision: options.linkedRevision,
                providerIdentity: options.providerIdentity !== undefined
                    ? options.providerIdentity
                    : activeOwnerWindow && !options.resourceRef
                        ? scopedWindowProviderIdentity(windowKey, sourceResource)
                        : undefined,
                pickerDialogId: options.pickerDialogId,
                pickerRoot: options.pickerRoot,
                pickerParameters: options.parameters,
            }
        );

        console.debug('[window.open][created]', JSON.stringify({created:!!winObj,active:activeWindows.peek().some(entry=>entry.windowId===winObj?.windowId),modal:!!winObj?.isModal,picker:!!winObj?.pickerDialogId}));
        if (presentation?.open && origin.peek() === presentation && winObj?.windowId &&
            activeWindows.peek().some(entry => entry.windowId === winObj.windowId)) {
            closeDialog({dialogId: props.closeDialogOnOpen});
        }
        const entryBase = {
            resolve: null,
            options,
            outbound,
            caller: {
                windowId,
                dataSourceRef: props.context?.identity?.dataSourceRef || undefined,
            },
        };

        if (props[namedReturn]) {
            if (!winObj || !activeWindows.peek().some(entry => entry.windowId === winObj.windowId)) return false;
            pendingWindowResolvers.set(winObj.windowId, {...entryBase, returnAction: props[namedReturn]});
            return true;
        }
        if (options.awaitResult) {
            return new Promise((resolve) => {
                pendingWindowResolvers.set(winObj.windowId, {
                    ...entryBase,
                    resolve,
                });
            });
        } else if (outbound.length > 0) {
            pendingWindowResolvers.set(winObj.windowId, entryBase);
        }
        return undefined;
    };


    const closeWindow = (props = {}) => {
        if ((props.windowId != null || props.windowID != null) && pendingWindowResolvers.get(windowId)?.returnAction) return false;
        cancelDialogsOwnedByWindow(windowId);
        removeWindow(windowId);
    }

    const selectTab = (props = {}) => {
        const parameters = props?.parameters || {};
        const args = Array.isArray(props?.execution?.args) ? props.execution.args : [];
        const tabId = String(props?.tabId ?? parameters.tabId ?? args[0] ?? '').trim();
        const containerId = String(props?.containerId ?? parameters.containerId ?? args[1] ?? '').trim();
        const focusSelector = String(props?.focusSelector ?? parameters.focusSelector ?? args[2] ?? '').trim();
        if (!windowId || !tabId) return false;
        sendBusMessage(windowId, {
            type: 'selectTab',
            tabId,
            ...(containerId ? {containerId} : {}),
        });
        if (focusSelector && typeof document !== 'undefined') {
            setTimeout(() => {
                try {
                    document.querySelector(focusSelector)?.focus?.({preventScroll: true});
                } catch (_) {}
            }, 0);
        }
        return true;
    }

    const openTarget = (props = {}) => {
        const target = props?.target;
        if (!target || typeof target !== 'object') {
            return undefined;
        }
        if (String(target.kind || '').trim().toLowerCase() !== 'window') {
            return undefined;
        }
        const options = {};
        if (typeof target.windowKey === "string" && target.windowKey.startsWith("report://") && target.resourceRef?.uri === target.windowKey) {
            options.resourceRef = target.resourceRef;
            options.providerIdentity = target.providerIdentity;
        }
        if (target.revision !== undefined) options.linkedRevision = String(target.revision);
        if (target.awaitResult === true) options.awaitResult = true;
        if (target.newInstance === true) options.newInstance = true;
        if (target.autoIndexTitle === true) options.autoIndexTitle = true;
        if (target.modal === true) options.modal = true;
        if (target.size) options.size = target.size;
        if (target.width !== undefined) options.width = target.width;
        if (target.height !== undefined) options.height = target.height;
        if (target.footer !== undefined) options.footer = target.footer;
        if (target.navigation && typeof target.navigation === 'object' && !Array.isArray(target.navigation)) {
            options.navigation = {...target.navigation};
        }
        if (String(target.chipName || '').trim()) {
            options.navigation = {...(options.navigation || {}), chipName: String(target.chipName).trim()};
        }
        if (String(target.chipIcon || '').trim()) {
            options.navigation = {...(options.navigation || {}), chipIcon: String(target.chipIcon).trim()};
        }
        if (Array.isArray(target.identityParameters) && target.identityParameters.length > 0) {
            options.identityParameters = [...target.identityParameters];
        }
        const currentWindow =
            activeWindows.peek().find((entry) => String(entry?.windowId || '').trim() === String(windowId || '').trim())
            || props?.context?.windowState
            || getWindowContext(windowId)?.windowState
            || null;
        if (currentWindow) {
            if (target.presentation !== undefined) options.presentation = target.presentation;
            else if (currentWindow.presentation !== undefined) options.presentation = currentWindow.presentation;

            if (target.region !== undefined) options.region = target.region;
            else if (currentWindow.region !== undefined) options.region = currentWindow.region;

            if (target.conversationId !== undefined) options.conversationId = target.conversationId;
            else if (currentWindow.conversationId !== undefined) options.conversationId = currentWindow.conversationId;

            if (target.workspaceSharePct !== undefined) options.workspaceSharePct = target.workspaceSharePct;
            else if (currentWindow.workspaceSharePct !== undefined) options.workspaceSharePct = currentWindow.workspaceSharePct;

            if (target.workspaceMinHeight !== undefined) options.workspaceMinHeight = target.workspaceMinHeight;

            if (target.workspaceCollapsed !== undefined) options.workspaceCollapsed = target.workspaceCollapsed;
            else if (currentWindow.workspaceCollapsed !== undefined) options.workspaceCollapsed = currentWindow.workspaceCollapsed;

            const normalizedPresentation = String(options.presentation || '').trim().toLowerCase();
            const normalizedRegion = String(options.region || '').trim().toLowerCase();
            if (normalizedPresentation === 'hosted' && normalizedRegion === 'chat.top') {
                options.replaceHostedRegion = target.replaceHostedRegion !== false;
                options.replaceHostedWindowId = currentWindow.windowId;
                options.parentKey = target.parentKey !== undefined ? target.parentKey : currentWindow.parentKey;
                options.navigationTrail = buildWorkspaceNavigationTrail(currentWindow, target);
            }
        }
        const context = props.context || props.execution?.context;
        const open = returnAction => openWindow({
            [namedReturn]: returnAction,
            closeDialogOnOpen: target.closeDialogOnOpen,
            execution: {
                args: [
                    target.windowKey,
                    target.windowTitle || '',
                    target.windowData || '',
                    target.inTab !== false,
                    options,
                ],
            },
            parameters: target.parameters || {},
            context,
        });
        if (target.onResult === undefined) return open();
        const receipt = windowReturn(context || getWindowContext(windowId), windowId, target);
        if (!receipt) return false;
        // A returning child must not replace its parent or adopt an existing
        // window and redirect that window's outstanding response.
        options.newInstance = true;
        options.replaceHostedRegion = false;
        let registered = false;
        try {
            registered = open(receipt) === true;
            return registered;
        } finally {
            if (!registered) receipt.dispose();
        }
    }

    const exportDashboard = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const metadata = ctx?.metadata;
        const container = metadata?.view?.content;
        if (!container) {
            throw new Error(`dashboard view content not found for window: ${windowId}`);
        }

        const rootElement = typeof document !== 'undefined'
            ? document.querySelector(`[data-window-id="${windowId}"]`)
            : null;
        const filename = props?.execution?.args?.[0] || props?.parameters?.filename || `${windowId}-dashboard.html`;
        const {html} = buildStandaloneDashboardDocument({
            container,
            context: ctx,
            rootElement,
            title: container?.title,
            subtitle: container?.subtitle,
        });
        downloadDashboardHtml({html, filename});
        return true;
    }

    const setDashboardFilter = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const dashboardId = props?.execution?.args?.[0] || props?.parameters?.dashboardId || ctx?.metadata?.view?.content?.id || 'dashboard';
        const patch = props?.execution?.args?.[1] || props?.parameters?.patch || {};
        const dashboardKey = `${windowId}:${dashboardId}`;
        const filterSignal = getDashboardFilterSignal(dashboardKey);
        filterSignal.value = {
            ...(filterSignal.peek() || {}),
            ...(patch || {}),
        };
        return true;
    }

    const clearDashboardFilters = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const dashboardId = props?.execution?.args?.[0] || props?.parameters?.dashboardId || ctx?.metadata?.view?.content?.id || 'dashboard';
        const fields = props?.execution?.args?.[1] || props?.parameters?.fields || null;
        const dashboardKey = `${windowId}:${dashboardId}`;
        const filterSignal = getDashboardFilterSignal(dashboardKey);
        if (Array.isArray(fields) && fields.length > 0) {
            const next = {...(filterSignal.peek() || {})};
            fields.forEach((field) => delete next[field]);
            filterSignal.value = next;
        } else {
            filterSignal.value = {};
        }
        return true;
    }

    const setDashboardSelection = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const dashboardId = props?.execution?.args?.[0] || props?.parameters?.dashboardId || ctx?.metadata?.view?.content?.id || 'dashboard';
        const selectionPatch = props?.execution?.args?.[1] || props?.parameters || {};
        const dashboardKey = `${windowId}:${dashboardId}`;
        setDashboardSelectionState({
            windowId,
            dashboardKey,
            dimension: selectionPatch.dimension || null,
            entityKey: selectionPatch.entityKey ?? null,
            pointKey: selectionPatch.pointKey ?? null,
            selected: selectionPatch.selected ?? null,
            sourceBlockId: selectionPatch.sourceBlockId || null,
        });
        return true;
    }

    const clearDashboardSelection = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const dashboardId = props?.execution?.args?.[0] || props?.parameters?.dashboardId || ctx?.metadata?.view?.content?.id || 'dashboard';
        const sourceBlockId = props?.execution?.args?.[1]?.sourceBlockId || props?.parameters?.sourceBlockId || null;
        const dashboardKey = `${windowId}:${dashboardId}`;
        setDashboardSelectionState({
            windowId,
            dashboardKey,
            dimension: null,
            entityKey: null,
            pointKey: null,
            selected: null,
            sourceBlockId,
        });
        return true;
    }

    const resetDashboardState = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const container = ctx?.metadata?.view?.content || null;
        const dashboardId = props?.execution?.args?.[0] || props?.parameters?.dashboardId || container?.id || 'dashboard';
        const dashboardKey = `${windowId}:${dashboardId}`;
        const defaults = buildDashboardDefaultFilters(container);

        getDashboardFilterSignal(dashboardKey).value = defaults;
        setDashboardSelectionState({
            windowId,
            dashboardKey,
            dimension: null,
            entityKey: null,
            pointKey: null,
            selected: null,
            sourceBlockId: 'window.resetDashboardState',
        });
        return true;
    }

    const getDashboardState = (props = {}) => {
        const base = getWindowContext(windowId);
        const ctx = props.context || base?.Context?.(base?.identity?.dataSourceRef);
        const container = ctx?.metadata?.view?.content || null;
        const dashboardId = props?.execution?.args?.[0] || props?.parameters?.dashboardId || container?.id || 'dashboard';
        const dashboardKey = `${windowId}:${dashboardId}`;
        return {
            ok: true,
            windowId,
            dashboardId,
            dashboardKey,
            title: container?.title || '',
            filters: getDashboardFilterSignal(dashboardKey).peek() || {},
            selection: getDashboardSelectionSignal(dashboardKey).peek() || {},
            blockIds: Array.isArray(container?.containers) ? container.containers.map((block) => block?.id).filter(Boolean) : [],
        };
    }

    const commitWindow = (props = {}) => {
        const returning = pendingWindowResolvers.get(windowId)?.returnAction;
        if (returning) {
            if (props.windowId != null || props.windowID != null) return false;
            const payload = snapshotResourceValue(props.payload ?? {});
            pendingWindowResolvers.delete(windowId);
            closeWindow();
            returning.settle({status:'committed', payload});
            return;
        }
        let { payload = {} } = props;

        if ((!payload || (Array.isArray(payload) ? payload.length === 0 : Object.keys(payload).length === 0))) {
            if (props?.selected && typeof props.selected === 'object') {
                payload = props.selected;
            } else if (props?.item && typeof props.item === 'object') {
                payload = props.item;
            } else if (props?.row && typeof props.row === 'object') {
                payload = props.row;
            }
        }

        // If caller did not supply an explicit payload, fall back to using
        // the currently selected record of the active data source (when
        // available).  This mirrors the behaviour of legacy Forge metadata
        // where toolbar actions implicitly operate on the selected row.
        if (
            (!payload || (Array.isArray(payload) ? payload.length === 0 : Object.keys(payload).length === 0)) &&
            props?.context?.handlers?.dataSource?.getSelection
        ) {
            try {
                const sel = props.context.handlers.dataSource.getSelection();
                if (sel && (sel.selected || sel.selection)) {
                    // Normalise to object; multi-selection returns {selection: []}
                    payload = sel.selected ?? sel.selection ?? sel;
                }
            } catch (e) {
                // Non-fatal – fall back to empty payload when selection lookup fails
                console.warn('commitWindow: failed to derive payload from selection', e);
            }
        }
        const entry = pendingWindowResolvers.get(windowId);
        if (entry) {
            const { resolve, outbound = [], caller } = entry;

            if (caller && outbound.length > 0) {
                try {
                    const callerCtxBase = getWindowContext(caller.windowId);
                    if (callerCtxBase) {
                        const callerCtx = callerCtxBase.Context(caller.dataSourceRef);

                        const parseStore = (str) => {
                            const [dsRaw, storeRaw] = str.split(':');
                            const ds = dsRaw || caller.dataSourceRef;
                            return { ds, store: storeRaw };
                        };

                        outbound.forEach((row) => {
                            const valPath = row.location || row.name;
                            const value = resolveSelector(payload, valPath);

                            let { ds, store } = parseStore(row.to);
                            if (store === 'query') store = 'input.query';
                            if (store === 'path') store = 'input.path';
                            const targetCtx = ds === caller.dataSourceRef ? callerCtx : callerCtxBase.Context(ds);

                            switch (store) {
                                case 'form':
                                    targetCtx.handlers.dataSource.setFormField({ item: { id: row.name, bindingPath: row.name }, value });
                                    break;
                                case 'filter':
                                    targetCtx.handlers.dataSource.setFilterValue({ item: { id: row.name, bindingPath: row.name }, value });
                                    break;
                                case 'selection':
                                    targetCtx.handlers.dataSource.setSelected({ selected: value });
                                    break;
                                case 'metrics':
                                    targetCtx.signals.metrics.value = {
                                        ...targetCtx.signals.metrics.peek(),
                                        [row.name]: value,
                                    };
                                    break;
                                case 'input.query':
                                case 'query':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        query: { ...(targetCtx.signals.input.peek().query || {}), [row.name]: value },
                                    };
                                    break;
                                case 'input.headers':
                                case 'headers':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        headers: { ...(targetCtx.signals.input.peek().headers || {}), [row.name]: value },
                                    };
                                    break;
                                case 'input.body':
                                case 'body':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        body: { ...(targetCtx.signals.input.peek().body || {}), [row.name]: value },
                                    };
                                    break;
                                case 'input.path':
                                case 'path':
                                    targetCtx.signals.input.value = {
                                        ...targetCtx.signals.input.peek(),
                                        path: { ...(targetCtx.signals.input.peek().path || {}), [row.name]: value },
                                    };
                                    break;
                                default:
                                    console.warn('commitWindow: unsupported store', store);
                            }
                        });
                    }
                } catch (e) {
                    console.error('commitWindow outbound processing error', e);
                }
            }

            if (resolve) resolve(payload);
            pendingWindowResolvers.delete(windowId);
        }
        closeWindow();
    };


    const openDialog = (props = {}) => {
        const { preparedReview, inlineHost, ...presentation } = props;
        const { execution = {}, parameters = {} } = presentation;
        const { args = [] } = execution;

        if (args.length === 0) throw new Error('args[0] (dialog id) required');

        const dialogId = args[0];
        const dialogKey = getDialogId(dialogId);

        // Detect options object as last arg when typeof === 'object'
        let options = {};
        if (args.length > 1 && typeof args[args.length - 1] === 'object') {
            options = args[args.length - 1] || {};
        }
        const dialogSignal = getDialogSignal(dialogKey);

        const existingSignal = dialogSignal.peek() || {};
        if (existingSignal.open) {
            dialogSignal.value = {
                ...existingSignal,
                focusRequest: Number(existingSignal.focusRequest || 0) + 1,
            };
            const busy = dialogResult('busy', 'dialog_already_open');
            return options.awaitResult ? Promise.resolve(busy) : busy;
        }

        const parameterDefinitions = Array.isArray(execution.parameters) ? execution.parameters : [];
        const paramDefs = Array.isArray(options.parameters)
            ? options.parameters
            : parameterDefinitions;
        const outbound = paramDefs.filter((p) => {
            if (p.direction === 'out') return true;
            if (p.output === true) return true;
            if (typeof p.from === 'string' && p.from.endsWith(':output')) return true;
            return false;
        });

        // Resolve parameter definitions to a plain args object using caller context
        // and honor explicit caller-provided parameters when present.
        let inboundParams = {};
        try {
            const callerBase = getWindowContext(windowId);
            const callerRef = props.context?.identity?.dataSourceRef || (callerBase?.identity?.dataSourceRef);
            const callerCtx = callerBase ? callerBase.Context(callerRef) : null;
            if (callerCtx) {
                const defs = Array.isArray(options.parameters) ? options.parameters : parameterDefinitions;
                inboundParams = resolveParameters(defs || [], callerCtx) || {};
            }
        } catch (e) {
            console.warn('[openDialog] resolveParameters error', e);
        }

        const explicitParameters = (parameters && typeof parameters === 'object')
            ? parameters
            : {};
        const argsObj = Object.keys(explicitParameters).length > 0
            ? explicitParameters
            : inboundParams;

        const {context: callerContext, ...presentationProps} = {...presentation, ...options, parameters};
        // Keep native callback access without serializing the live runtime graph.
        if (callerContext !== undefined) Object.defineProperty(presentationProps, 'context', {
            value: callerContext, writable: true, configurable: true,
        });
        if (inlineHost?.target) Object.defineProperty(presentationProps, 'inlineHost', {value: inlineHost});
        captureDialogReview(props.context || getWindowContext(windowId), dialogId, preparedReview?.parameters ?? argsObj,
            presentationProps, preparedReview?.selectionCurrent);

        // Set dialog signal (open + props + args) in a single write to avoid reactive cycles
        try {
            const sig = getDialogSignal(dialogKey);
            const prev = sig.peek();
            const selectionMode = options?.multiple === true
                ? 'multi'
                : (options?.multiple === false ? 'single' : prev?.selectionMode);
            sig.value = {
                ...prev,
                open: true,
                focusRequest: Number(prev?.focusRequest || 0) + 1,
                selectionMode,
                props: presentationProps,
                args: argsObj,
            };
        } catch (_) {
            // Fallback to legacy helper
            openViewDialog(dialogSignal, presentationProps);
        }

        const entryBase = {
            resolve: null,
            options,
            outbound,
            caller: {
                windowId,
                dataSourceRef: props.context?.identity?.dataSourceRef || undefined,
            },
            owner: {
                windowId,
                conversationId: options.conversationId || props.context?.identity?.conversationId || undefined,
                dataSourceRef: props.context?.identity?.dataSourceRef || undefined,
                controlId: options.ownerControlId || props.context?.identity?.controlId || undefined,
                contextKind: options.contextKind || props.context?.identity?.contextKind || undefined,
                contextId: options.contextId || props.context?.identity?.contextId || undefined,
            },
            returnFocusElement: typeof document !== 'undefined' ? document.activeElement : null,
        };

        if (options.awaitResult) {
            return new Promise((resolve) => {
                pendingDialogResolvers.set(dialogKey, { ...entryBase, resolve });
            });
        } else if (outbound.length > 0) {
            pendingDialogResolvers.set(dialogKey, entryBase);
        }
        return undefined;
    };

    const closeDialog = (props = {}) => {
        const { dialogId } = props || {};
        if (!dialogId) return;
        const dialogKey = getDialogId(dialogId);
        const sig = getDialogSignal(dialogKey);
        settlePendingDialog(dialogKey, dialogResult('canceled', 'closed'));
        closeViewDialog(sig);
    }

    const callerArgs = () => {
        const sig = getDialogSignal(getDialogId(dialogId));
        return dialogArgs(sig);
    }

    const configuredVerification = createConfiguredVerification(windowId);
    return {
        ...Object.fromEntries(['verify', 'review', 'validate', 'invalidate', 'output', 'load'].map(operation =>
            [operation + 'ConfiguredField', input => configuredVerification(operation, input)])),
        runVerificationProbe,
        beginPrivateResult: ({context}) => beginPrivateResult(windowId, context),
        showPrivateResult: ({context, label, sealed}) => showPrivateResult(windowId, context, label, sealed),
        clearPrivateResult: () => clearPrivateResult(windowId),
        createFieldVerification: options => createFieldVerification(windowId, options),
        openWindow,
        openTarget,
        openOwnedForm: ({execution = {}, parameters = {}} = {}) => {
            const [target] = execution.args || [];
            const inbound = Array.isArray(parameters.outbound) ? parameters.inbound : parameters;
            return openOwnedForm({...target, originId: windowId, parameters: inbound});
        },
        selectTab,
        closeWindow,
        exportDashboard,
        setDashboardFilter,
        clearDashboardFilters,
        setDashboardSelection,
        clearDashboardSelection,
        resetDashboardState,
        getDashboardState,
        openDialog,
        openPreparedDialog,
        closeDialog,
        callerArgs,
        commit: commitWindow,
        commitWindow,
    }

}
