// useGenericDataSourceHandlers.js
import {resolveParameters} from "./parameters.js";
import {setSelector} from "../utils/selector.js";
import {shouldSelectRowForCellAction} from "../components/table/basic/cellActionSelection.js";

const Execution = (context, messageBus) => {
    const executions = [];

    const executeHandler = (execution, args = {}) => {

        let result = null;
        let error = null;
        try {
            let parameters = {};
            // Resolve parameters before executing handler
            if (execution.parameters && execution.parameters.length > 0) {
                parameters = resolveParameters(execution.parameters, context);
            }

            const initHandler = execution.initHandler;
            if (initHandler) {
                const success = initHandler({execution, ...args, parameters})
                if (!success) {
                    return false;
                }
            }

            const handler = execution.handler;
            // Pass context through to service handlers so they can access DS state
            if (typeof handler !== 'function') {
                // Don’t crash the UI when metadata references a missing handler.
                // This commonly happens when a view is opened before a service
                // is wired, or when metadata drifts across versions.
                console.error('[forge][event] handler is not a function', {
                    id: execution?.id,
                    handler: execution?.handler,
                });
                return null;
            }
            result = handler({execution, ...args, parameters, context});

            if (result !== false && execution.state && typeof execution.state === 'object' && !Array.isArray(execution.state)) {
                const signal = context?.signals?.windowForm;
                if (signal) {
                    const current = signal.peek?.() || signal.value || {};
                    signal.value = { ...current, ...execution.state };
                }
            }

            if (execution.onSuccessHandler) {
                return execution.onSuccessHandler({execution, ...args, result, parameters});
            }

            return result;
        } catch (e) {
            error = e;
            console.error("executeHandler error", execution.id, e);
            const onErrorHandler = execution.onErrorHandler;
            if (onErrorHandler) {
                onErrorHandler({execution, ...args, error: e});
            } else {
                // Avoid throwing from UI-driven events (especially state events like
                // onValue/onVisible) because it breaks rendering.
                return null;
            }
        } finally {
            if (execution.onDoneHandler) {
                let parameters = {};
                // Resolve parameters before executing handler
                if (execution.parameters && execution.parameters.length > 0) {
                    parameters = resolveParameters(execution.parameters, context);
                }
                return execution.onDoneHandler({execution, ...args, result, error, parameters});
            }
        }
    };

    const scheduleHandler = (execution, args = {}) => {
        messageBus.value = [...messageBus.peek(), {execution: execution, args}];
    };

    let inited = false;
    const init = () => {
        if (!inited) {
            inited = true;
        } else {
            return;
        }

        for (const execution of executions) {
            if (execution.init) {
                execution.initHandler = context.lookupHandler(execution.init);
            }
            if (execution.onError) {
                execution.onErrorHandler = context.lookupHandler(execution.onError);
            }
            if (execution.onDone) {
                execution.onDoneHandler = context.lookupHandler(execution.onDone);
            }
            if (execution.onSuccess) {
                execution.onSuccessHandler = context.lookupHandler(execution.onSuccess);
            }

            if (!execution.handler) {
                try {
                    const h = context.lookupHandler(execution.id);
                    // eslint-disable-next-line no-console
                    execution.handler = h;
                } catch (e) {
                    // eslint-disable-next-line no-console
                    console.error('[forge][event] lookup handler failed', execution.id, e);
                    throw e;
                }
            }
            // Prepare arguments and parameters
            execution.args = execution.args || [];
            execution.parameters = execution.parameters || [];
        }
    };

    const execute = (args = {}) => {
        init();
        let ret = false;
        for (const execution of executions) {
            if (execution.async) {
                execution["execute"] = (args) => {
                    return executeHandler(execution, args);
                };
                scheduleHandler(execution, args);
                continue;
            }
            ret = executeHandler(execution, args);
        }
        return ret;
    };

    // Explicit invocation identity keeps strict async errors local to Operate;
    // ordinary human callbacks continue using execute(), even while this awaits.
    const executeStrict = async (args = {}) => {
        init();
        let result;
        for (const execution of executions) {
            const parameters=execution.parameters?.length?resolveParameters(execution.parameters,context):{};
            let error=null;
            try {
                if(execution.initHandler && await execution.initHandler({execution,...args,parameters,context})===false)throw new Error('normal UI initialization rejected the action');
                result=await execution.handler({execution,...args,parameters,context});
                if (execution.id === 'window.openPreparedDialog' && result?.status !== 'opened') {
                    throw result?.error || new Error('Dialog preparation did not open the dialog.');
                }
                if(result===false)throw new Error('normal UI handler rejected the action');
                if(execution.state && typeof execution.state==='object' && context?.signals?.windowForm)context.signals.windowForm.value={...(context.signals.windowForm.peek?.() || {}),...execution.state};
                if(execution.onSuccessHandler)result=await execution.onSuccessHandler({execution,...args,result,parameters,context});
            } catch(cause) {
                error=cause;
                if(execution.onErrorHandler)await execution.onErrorHandler({execution,...args,error:cause,parameters,context});
                throw cause;
            } finally {
                if(execution.onDoneHandler)await execution.onDoneHandler({execution,...args,result,error,parameters,context});
            }
        }
        return result;
    };

    const handlerName = () => {
        init();
        if (executions.length === 0) {
            return null;
        }
        return executions[0].id;
    };

    const push = (execution) => {
        executions.push(execution);
    };

    const prepend = (execution) => {
        executions.unshift(execution);
    };

    const size = () => executions.length;
    const hasExecution = () => (executions?.length || 0) > 0;
    execute.operate=executeStrict;
    return {execute, executeStrict, push, prepend, size, handlerName, isDefined: hasExecution};
};

function indexExecution(context, on, handlers, messageBus) {
    on.forEach(({event, init, handler, onError, onDone, onSuccess, async, args, parameters, state, prepareRead}) => {
        // Alias handling for common event names
        let evtKey = event;
        if (event === 'onSelection') evtKey = 'onItemSelect';
        if (!handlers[evtKey]) {
            handlers[evtKey] = Execution(context, messageBus);
        }
        handlers[evtKey].push({id: handler, init, onError, onSuccess, onDone, async, args, parameters, state, prepareRead, handler: null});
    });
}

const isStateEvent = (key) => {
    return ["onValue", "onProperties", "onReadonly", "onValidate", "onVisible"].includes(key);
};

export const useControlEvents = (context, items = [], state) => {
    const {signals} = context;
    const {message} = signals;
    const result = {};

    items.forEach((item) => {
        if (!item.id) {
            return;
        }

        const on = item.on || [];
        const handlers = {};
        switch (item.type) {
            case "button":
                handlers.onClick = Execution(context, message);
                break;
            case "select": // fallthrough
            case "dropdown":
                handlers.onItemSelect = Execution(context, message);
                break;
            case "multiSelect":
                handlers.onChange = Execution(context, message);
                handlers.onItemSelect = Execution(context, message);
                break;
            case "number":
            case "numeric": // fallthrough
            case "currency":
                handlers.onValueChange = Execution(context, message);
                break;
            case "label": // fallthrough
            case "progressBar":
                // No handler needed for label and progressBar
                break;
            default:
                handlers.onChange = Execution(context, message);
                break;
        }
        if (on.length === 0 && Object.keys(handlers).length === 0) {
            result[item.id] = {events: {}, stateEvents: {}};
            return;
        }
        const normalizedOn = on.map((execution) => (
            execution?.event === 'onChange' && ['number', 'numeric', 'currency'].includes(item.type)
                ? {...execution, event: 'onValueChange'}
                : execution
        ));
        indexExecution(context, normalizedOn, handlers, message);
        if (state) {
            const [data, setData] = state;
            const execution = {
                id: "setData",
                handler: ({item, value}) => {
                    setData((prevData) => {
                        const fieldKey = item.dataField || item.bindingPath || item.id;
                        return setSelector(prevData, fieldKey, value);
                    });
                },
            };

            for (const key in handlers) {
                if (handlers[key] && handlers[key].isDefined()) {
                    if (handlers[key].id === "setData") {
                        handlers[key].handler = execution.handle;
                    }
                }
            }

            if (handlers.onChange && item.type !== 'file') {
                handlers.onChange.isDefined() ? handlers.onChange.prepend(execution) : handlers.onChange.push(execution);
            }
            if (handlers.onValueChange) {
                handlers.onValueChange.isDefined() ? handlers.onValueChange.prepend(execution) : handlers.onValueChange.push(execution);
            }
            if (handlers.onItemSelect) {
                handlers.onItemSelect.isDefined() ? handlers.onItemSelect.prepend(execution) : handlers.onItemSelect.push(execution);
            }
        } else {

            const scope = item.scope || 'form';
            let changeHandler = ""
            let changeImplementation;
            switch (scope) {
                case 'filter':
                    changeHandler = 'dataSource.setFilterValue';
                    break;
                case 'windowForm':
                    changeHandler = 'windowForm.setField';
                    changeImplementation = ({item, value}) => {
                        const signal = context?.signals?.windowForm;
                        if (!signal) return false;
                        const field = item.dataField || item.bindingPath || item.id;
                        signal.value = setSelector(signal.peek?.() || signal.value || {}, field, value);
                        return true;
                    };
                    break;
                default:
                    changeHandler = 'dataSource.setFormField';
                    break;
            }
            if (handlers.onChange && item.type !== 'file') {
                const execution = {id: changeHandler, handler: changeImplementation};
                handlers.onChange.isDefined() ? handlers.onChange.prepend(execution) : handlers.onChange.push(execution);
            }
            if (handlers.onValueChange) {
                const execution = {id: changeHandler, handler: changeImplementation};
                handlers.onValueChange.isDefined() ? handlers.onValueChange.prepend(execution) : handlers.onValueChange.push(execution);
            }
            if (handlers.onItemSelect) {
                const execution = {id: changeHandler, handler: changeImplementation};
                handlers.onItemSelect.isDefined() ? handlers.onItemSelect.prepend(execution) : handlers.onItemSelect.push(execution);
            }
        }

        const events = {};
        const stateEvents = {};
        for (const key in handlers) {
            if (handlers[key] && handlers[key].isDefined()) {
                if (isStateEvent(key)) {
                    stateEvents[key] = (props) => handlers[key].execute({...props, item, state, context});
                    continue;
                }
                switch (key) {

                    case "onBlur":
                    case "onClick":
                    case "onTagClick":
                    case "onCountClick":
                        events[key] = (event) => {
                            const value = event?.target?.value;
                            return handlers[key].execute({event, item, value, state, context});
                        };
                        break;
                    case "onChange":
                        switch (item.type) {
                            case "keyValuePairs": // fallthrough
                            case "date": // fallthrough
                            case "datetime": // fallthrough
                            case "multiSelect": // fallthrough
                            case "treeMultiSelect":
                                events["onChange"] = (value) => {
                                    return handlers[key].execute({item, value, state, context});
                                };
                                break;
                            case "checkbox":
                            case "toggle":
                                events["onChange"] = (event) => {
                                    const value = typeof event === 'boolean' ? event : event?.target?.checked;
                                    return handlers[key].execute({event, item, value, state, context});
                                };
                                break;
                            default:
                                events["onChange"] = (event) => {
                                    const value = event?.target?.value ?? event;
                                    return handlers[key].execute({event, item, value, state, context});
                                };
                        }
                        break;
                    case "onValueChange":
                        events["onValueChange"] = (value) => {
                            return handlers[key].execute({item, value, state, context});
                        };
                        break;
                    case "onItemSelect":
                        events["onItemSelect"] = (selected) => {
                            // Blueprint Select passes the entire selected object; extract value when present.
                            const value = (selected && selected.value !== undefined) ? selected.value : selected;
                            return handlers[key].execute({selected, item, value, state, context});
                        };
                        break;
                    default:
                        // Handle other event keys if necessary
                        break;
                }
            }
        }

        for(const [key,callback] of Object.entries(events)) {
            callback.operate = value => {
                const normalized=key==='onItemSelect'?(value?.value ?? value):['checkbox','toggle'].includes(item.type)?(typeof value==='boolean'?value:value?.target?.checked):(value?.target?.value ?? value);
                return handlers[key].executeStrict({event:value,selected:key==='onItemSelect'?value:undefined,item,value:normalized,state,context});
            };
        }
        result[item.id] = {events, stateEvents};
    });

    return result;
};


export const fileBrowserHandlers = (context, config) => {
    const {signals} = context;
    const {message} = signals;
    const {on = []} = config;
    const handlers = {
        onInit: Execution(context, message),
        onNodeSelect: Execution(context, message),
        onFileSelect: Execution(context, message),
        onFolderSelect: Execution(context, message),
        // Hook to transform the collection before tree build
        onPrepareTreeData: Execution(context, message),
    };
    indexExecution(context, on, handlers, message);

    if (!handlers.onInit.isDefined()) {
        // Default behavior to fetch collection
        handlers.onInit.push({id: "dataSource.fetchCollection"});
    }
    if (!handlers.onNodeSelect.isDefined()) {
        // Default onSelect behavior
        handlers.onNodeSelect.push({id: "dataSource.toggleSelection"});
    }

    return handlers;
};

export const treeBrowserHandlers = (context, config) => {
    return fileBrowserHandlers(context, config);
};





export const tableHandlers = (context, container) => {
    const {signals} = context;
    const {message} = signals;
    const {on = []} = container.table;
    const handlers = {
        onInit: Execution(context, message),
        onRowSelect: Execution(context, message),
        onApplyFilter: Execution(context, message),
    };
    indexExecution(context, on, handlers, message);

    // Explicit authored initialization still runs. Only the implicit fetch must
    // respect the datasource/container owner (for example a derived collection).
    if (!handlers.onInit.isDefined() && container.fetchData !== false && context.dataSource?.autoFetch !== false) {
        handlers.onInit.push({id: "dataSource.fetchCollection"});
    }
    if (!handlers.onRowSelect.isDefined()) {
        handlers.onRowSelect.push({id: "dataSource.toggleSelection"});
    }
    if (!handlers.onApplyFilter.isDefined()) {
        handlers.onApplyFilter.push({id: "dataSource.setFilter"});
    }

    return handlers;
};

// ---------------------------------------------------------------------------
// Chat Handlers
// ---------------------------------------------------------------------------
export const chatHandlers = (context, container) => {
    const { signals } = context;
    const { message } = signals;
    const on = (container.chat && container.chat.on) || [];

    const handlers = {
        onSubmit: Execution(context, message),
        onUpload: Execution(context, message),
        onSettings: Execution(context, message),
        onMicToggle: Execution(context, message),
        onAgentSelect: Execution(context, message),
        onModelSelect: Execution(context, message),
        onToolsChange: Execution(context, message),
        onReasoningSelect: Execution(context, message),
        onClearOverride: Execution(context, message),
        // New handler allowing callers (e.g. Chat Composer) to signal that a
        // previously initiated submission should be aborted/cancelled.
        // Typical usage is to allow the UI to provide a "Stop" button that
        // interrupts a long-running server side streaming response.
        onAbort: Execution(context, message),
    };

    indexExecution(context, on, handlers, message);

    return handlers;
};

export const dialogHandlers = (context, container) => {
    const {signals} = context;
    const {message} = signals;
    const rawActions = container && container.actions;
    const rawOn = container && container.on;
    const actions = Array.isArray(rawActions) ? rawActions : [];
    const on = Array.isArray(rawOn) ? rawOn : [];
    const handlers = {
        onInit: Execution(context, message),
        onOpen: Execution(context, message),
        onClose: Execution(context, message),
        actions: {},
    };
    actions.forEach((action) => {
        if (!action.on) {
            if (action.close === true || action.disabled === true || action.mutationCommand) {
                return;
            }
            throw new Error(`Action '${action.id}' 'on' attribute is required`);
        }
        const actionHandler = {
            onClick: Execution(context, message),
        };
        handlers.actions[action.id] = actionHandler;
        indexExecution(context, action.on, actionHandler, message);
    });

    if (on.length > 0) {
        indexExecution(context, on, handlers, message);
    }
    return handlers;
};

export const dataSourceEvents = (context, dataSource) => {
    const {signals} = context;
    const {message} = signals;
    const {on = []} = dataSource;
    const handlers = {
        onFetch: Execution(context, message),
        onSuccess: Execution(context, message),
        onError: Execution(context, message),
    };
    indexExecution(context, on, handlers, message);
    return handlers;
};

export const useCellEvents = ({context, cellSelection, columnHandlers = {}, onRowClick}) => {
    const keys = Object.keys(columnHandlers);
    const events = {};
    const stateEvents = {};
    if (keys.length === 0) return {events, stateEvents};
    const {isSelected} = context.handlers.dataSource;
    for (const key of keys) {
        const handler = columnHandlers[key];
        if (handler && handler.isDefined()) {
            if (isStateEvent(key)) {
                stateEvents[key] = () => handler.execute({...cellSelection, context});
                continue;
            }
            events[key] = (event) => {
                if (event && event.stopPropagation) {
                    event.stopPropagation();
                    if (shouldSelectRowForCellAction(cellSelection, isSelected({...cellSelection}))) {
                        onRowClick({event, ...cellSelection, context});
                    }
                }
                return handler.execute({event, ...cellSelection, context});
            };
        }
    }
    for(const [key,callback] of Object.entries(events))callback.operate=async event=>{
        event?.stopPropagation?.();
        if(shouldSelectRowForCellAction(cellSelection,isSelected({...cellSelection})))await (onRowClick?.operate || onRowClick)?.({event,...cellSelection,context});
        return await columnHandlers[key].executeStrict({event,...cellSelection,context});
    };
    return {events, stateEvents};
};

export const useColumnsHandlers = (context, columns = []) => {
    const {signals} = context;
    const {message} = signals;
    const cellHandlers = {};
    columns.forEach((col) => {
        if (!col.id) {
            return;
        }

        const handlers = {
            onClick: null,
            onChange: null,
            onValue: null,
        };

        const on = col.on || [];
        indexExecution(context, on, handlers, message);
        if (col.multiSelect) {
            if (!handlers.onClick) {
                handlers.onClick = Execution(context, message);
                handlers.onClick.push({id: "dataSource.toggleSelection"});
            }
            if (!handlers.onValue) {
                handlers.onValue = Execution(context, message);
                handlers.onValue.push({id: "dataSource.isSelected"});
            }
        }

        let isDefined = false;
        Object.keys(handlers).forEach((key) => {
            const handler = handlers[key];
            if (handler && handler.isDefined()) {
                isDefined = true;
            }
        });

        if (isDefined) {
            cellHandlers[col.id] = handlers;
        }
    });
    return cellHandlers;
};


export const useToolbarControlEvents = (context, items = [], filteredRows) => {
    const {signals} = context;
    const {message} = signals;
    const result = {};

    items.forEach((item) => {
        if (!item.id) {
            return;
        }

        const on = item.on || [];
        const handlers = {};
        handlers.onClick = Execution(context, message);
        if (on.length > 0) {
            indexExecution(context, on, handlers, message);
        } else {
            // Default event handlers for some items
            if (item.id === "filterList" || item.id === "filter") {
                handlers.onClick.push({id: "dataSource.openFilter"});
            } else if (item.id === "refresh") {
                handlers.onClick.push({id: "dataSource.fetchCollection"});
            } else if (item.id === "addNew") {
                    handlers.onClick.push({id: "dataSource.handleAddNew"});
            } else if (item.id === "save") {
                handlers.onClick.push({id: "dataSource.handleSave"});
            } else if (item.id === "settings") {
                handlers.onClick.push({id: "table.openSetting"});
            }
        }

        const events = {};
        const stateEvents = {};
        const filteredRowArgs = key => (key === 'onClick' || key === 'onReadonly') &&
            item.properties?.includeFilteredRows === true ? {filteredRows} : {};
        const eventArgs = (key, event) => ({context, event, item, ...filteredRowArgs(key)});
        for (const key in handlers) {
            const handler = handlers[key];
            if (handler && handler.isDefined()) {
                if (isStateEvent(key)) {
                    stateEvents[key] = () => handler.execute({context, item, ...filteredRowArgs(key)});
                    continue;
                }
                if (["onClick", "onChange", "onSelection", "onOpen"].includes(key)) {
                    events[key] = event => handler.execute(eventArgs(key, event));
                }
            }
        }
        for(const [key,callback]of Object.entries(events))callback.operate=event=>handlers[key].executeStrict(eventArgs(key,event));
        result[item.id] = {events, stateEvents};
    });

    return result;
};
