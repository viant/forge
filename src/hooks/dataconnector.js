import {captureWindowRead} from '../core/ui/workspaceRefresh.js';
import {createTransportConnector} from './connectorTransport.js';
import {recordWindowPerfPhase} from '../runtime/windowPerfPhases.js';
import {useSetting} from "../core/index.js";
import { getLogger } from "../utils/logger.js";
import { appendTargetContextQuery } from "../runtime/targetContext.js";
import { resolvePagingValues, withPagingInputs, withPagingSize } from "./paging.js";
import { buildDatasourceFetchPayload } from "./datasourceRequest.js";

const inFlightGetRequests = new Map();

function appendQueryParams(url, queryParams) {
    // An empty URL would fetch the host page, possibly with datasource inputs.
    if (!url?.trim()) {
        throw Object.assign(new Error('This data source has no configured endpoint.'), {code:'missing_endpoint'});
    }
    const encoded = queryParams?.toString?.() || '';
    if (!encoded) return url;
    const fragmentAt = url.indexOf('#');
    const base = fragmentAt < 0 ? url : url.slice(0, fragmentAt);
    const fragment = fragmentAt < 0 ? '' : url.slice(fragmentAt);
    const separator = base.includes('?') ? (base.endsWith('?') || base.endsWith('&') ? '' : '&') : '?';
    return `${base}${separator}${encoded}${fragment}`;
}


// Toggle with env var or config if you don't always want noisy logs.
// Guard `process` access because standalone browser previews may execute
// outside a Node-style global.
const STACK_DEBUG =
    typeof process !== 'undefined' &&
    process?.env?.STACK_DEBUG === '1';

function logCallerStack(name , maxFrames = 5) {
    const err = new Error();

    // Normalize and trim the stack
    const lines = (err.stack || '')
        .split('\n')
        // remove the first line: "Error"
        .slice(1)
        // remove this helper frame and the get() frame if present
        .filter(l => !/logCallerStack|^\s*at\s*get\s*\(/.test(l))
        .map(l => l.trim().replace(/^at\s+/, ''));

    const callers = lines.slice(0, maxFrames);
    if (callers.length) {
        console.log(`[${name}] (up to ${maxFrames}):\n${callers.join('\n')}`);
    } else {
        console.log('[${name}] (no caller frames available)');
    }
}

export function createDataConnector(dataSource, runtime = {}) {
    if (runtime.transport !== undefined) return createTransportConnector(dataSource, runtime);
    const {
        endpoints = {},
        targetContext = {},
        auth = {},
        prepareRequest,
        recoverWindowBinding,
        windowId = '',
        dataSourceRef = '',
    } = runtime || {};
    const {authStates, defaultAuthProvider} = auth;
    const {paging, parameters = []} = dataSource;

    function notifyUnauthorized(error) {
        if (!error || error.status !== 401 || error.authRequired !== true) {
            return;
        }
        for (const handlerName of ['handleUnauthorized', 'onUnauthorized', 'promptLogin', 'beginLogin']) {
            const fn = auth?.[handlerName];
            if (typeof fn === 'function') {
                try {
                    fn(error);
                    return;
                } catch (e) {
                    console.error(`Unauthorized handler ${handlerName} failed`, e);
                }
            }
        }
    }

    async function applyRequestPreparation({url, method, headers, queryParams, body}) {
        if (typeof prepareRequest !== 'function') {
            return {url, method, headers, queryParams, body};
        }
        const overrides = await prepareRequest({
            dataSource,
            url,
            method,
            headers,
            queryParams,
            body,
            endpoints,
            targetContext,
            auth,
        }) || {};
        return {
            url: typeof overrides.url === 'string' && overrides.url.trim() ? overrides.url : url,
            method: typeof overrides.method === 'string' && overrides.method.trim() ? overrides.method : method,
            headers: overrides.headers && typeof overrides.headers === 'object' ? overrides.headers : headers,
            queryParams: overrides.queryParams instanceof URLSearchParams ? overrides.queryParams : queryParams,
            body: Object.prototype.hasOwnProperty.call(overrides, 'body') ? overrides.body : body,
        };
    }

    function appendServiceTargetContext(queryParams) {
        if (dataSource?.service?.includeTargetContext) {
            appendTargetContextQuery(queryParams, targetContext);
        }
    }

    function logRejection(error) {
        if (error?.code !== 'invalid_response' && error?.name !== 'AbortError') {
            getLogger('connector').debug('request rejected', {dataSourceRef, status:error?.status, code:error?.code});
        }
    }

    async function readJSON(resp, operation, started) {
        try {
            return await resp.json();
        } catch (cause) {
            if (cause?.name !== 'SyntaxError') throw cause;
            const requestId = resp.headers?.get?.('X-Request-Id') || undefined;
            const error = Object.assign(new Error('The data provider returned an invalid response.', {cause}), {
                code: 'invalid_response', status: resp.status, requestId,
            });
            getLogger('connector').warn('request failed', JSON.stringify({
                operation, phase:'decode', elapsedMs:Date.now() - started, requestId,
                dataSourceRef, status:resp.status, code:error.code,
            }));
            throw error;
        }
    }

    function summarizeErrorPayload(raw) {
        const text = String(raw || '').trim();
        if (!text || text.startsWith('<')) {
            return '';
        }
        try {
            const parsed = JSON.parse(text);
            if (parsed && typeof parsed === 'object') {
                for (const key of ['message', 'error', 'detail']) {
                    const value = String(parsed?.[key] || '').trim();
                    if (value) {
                        return value;
                    }
                }
            }
        } catch (_) {
            // Fall back to the raw response text when the payload is not JSON.
        }
        return text;
    }

    async function makeRequestError(resp, prefix = 'Request error') {
        let detail = '';
        let code = '';
        let scope = '';
        try {
            const raw = await resp.clone().text();
            detail = summarizeErrorPayload(raw);
            try { const payload=JSON.parse(raw); if(typeof payload?.code==='string')code=payload.code; if(typeof payload?.scope==='string')scope=payload.scope; } catch (_) {}
        } catch (_) {
            // Best-effort only; preserve the status-based error when the body
            // cannot be read.
        }
        const message = detail
            ? `${prefix}: ${resp.status} ${resp.statusText}: ${detail}`
            : `${prefix}: ${resp.status} ${resp.statusText}`;
        const error = new Error(message);
        error.status = resp.status;
        error.statusText = resp.statusText;
        if(code)error.code=code;
        if(scope)error.scope=scope;
        error.isUnauthorized = !(resp.status===403 && code==='datasource_denied' && scope==='dataset') && (resp.status === 401 || resp.status === 403);
        error.authRequired = String(resp.headers?.get?.('X-Agently-Auth-Required') || '').toLowerCase() === 'true';
        // Failed-request diagnostics must never expose request credentials,
        // query parameters, fragments or response bodies.
        let responseURL = '';
        try {
            const parsed = new URL(resp.url);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                responseURL = parsed.origin + parsed.pathname;
            }
        } catch (_) { /* Missing or malformed response URLs stay omitted. */ }
        getLogger('connector').warn('request failed', JSON.stringify({
            url: responseURL,
            status: resp.status,
            authRequired: error.authRequired,
            ...(code ? {code} : {}),
        }));
        if (detail) {
            error.detail = detail;
        }
        return error;
    }


    /**
     * Replaces path placeholders, adds query inputParameters, or sets headers
     */
    function applyParameters({url, headers, queryParams, body}, inputParameters) {
        const log = getLogger('connector');
        let finalUrl = url;
        try { log.debug('[applyParameters]', { url, inputParameters, parameters }); } catch(_) {}
        if (!parameters || parameters.length === 0) {
            for(const k in inputParameters) {
                const value = inputParameters[k];
                finalUrl = finalUrl.replace(`{${k}}`, value);
            }
            return finalUrl;
        }

        for (const paramDef of parameters) {
            const {name, kind} = paramDef;
            const value = inputParameters[name];
            if (value == null) continue;

            switch (kind) {
                case "path":
                    // Replace {name} in the url
                    finalUrl = finalUrl.replace(`{${name}}`, value);
                    break;
                case "query":
                    queryParams.append(name, value);
                    break;
                case "header":
                    headers[name] = value;
                    break;
                case "body":
                    body[name] = value;
                    break;
                default:
                    // no-op
                    break;
            }
            for(const k in inputParameters) {
                const value = inputParameters[k];
                finalUrl = finalUrl.replace(`{${k}}`, value);
            }
        }
        try { log.debug('[resolvedUrl]', finalUrl); } catch(_) {}
        return finalUrl;
    }

    function getUrlAndHeaders(requestMethod) {
        const {service = {}} = dataSource;
        let url = service.URL || (!service.endpoint && /^\/(?![\\/])/.test(service.uri) ? service.uri : "");
        const method = requestMethod || service.method || "GET";
        if (service.uri && service.endpoint) {
            const baseEndpoint = endpoints[service.endpoint];
            if (!baseEndpoint) {
                throw new Error(`Endpoint config not found for: ${service.endpoint}`);
            }

            // Remove trailing slash from baseURL and leading slash from uri to avoid '//'
            const base = (baseEndpoint.baseURL || '').replace(/\/+$/, '');
            let uri = (service.uri || '')
            const methoSetting = service[method.toLowerCase()]
            if(methoSetting && methoSetting.uri) {
                uri = methoSetting.uri
            }
            uri = uri.replace(/^\/+/, '');
            url = base + '/' + uri;
        }


        // Auth header if token
        const headers = {};

        // Get auth provider from dataSource or use default
        const authProvider = dataSource.authProvider || defaultAuthProvider;

        const providerState = authStates?.[authProvider];
        if (providerState && providerState.jwtToken?.id_token) {
            headers["Authorization"] = `Bearer ${providerState.jwtToken.id_token}`;
        }

        return {method, url, headers};
    }


    /**
     * GET method
     * @param {Object} options - Query parameters and input parameters.
     * @param {Object} options.query - Query parameters.
     * @param {Array} options.inputParameters - Parameters to apply to the request.
     * @returns {Promise<Object>} - The JSON response.
     */
    async function request({query = {}, inputParameters = []}) {
        try {
            let {method, url, headers} = getUrlAndHeaders();
            let queryParams = new URLSearchParams();

            // Append query parameters
            Object.entries(query).forEach(([key, val]) => {
                if (val != null) queryParams.append(key, val);
            });

            // Prepare the request body
            let body = {};
            url = applyParameters({url, headers, queryParams, body}, inputParameters);
            appendServiceTargetContext(queryParams);
            ({url, method, headers, queryParams, body} = await applyRequestPreparation({url, method, headers, queryParams, body}));
            const finalUrl = appendQueryParams(url, queryParams);

            const request = {method, headers};
            if (Object.keys(body).length > 0) {
                request.body = JSON.stringify(body);
            }

            // Execute fetch request
            const resp = await fetch(finalUrl, request);
            if (!resp.ok) {
                const err = await makeRequestError(resp, 'GET request failed');
                notifyUnauthorized(err);
                throw err;
            }
            const data = await resp.text();
            // Return parsed JSON response
            return data;
        } catch (err) {
            logRejection(err);
            throw err;
        }
    }



    /**
     * GET method
     */
    async function get({filter = {}, page, cursor, pageSize, inputParameters = {}, cache = null, invocationId = null, signal = null, fresh = false, responseInfo = null, ifNoneMatch = '', bindingRetry = false, admitWriter} = {}) {
        try {
            let {method, url, headers} = getUrlAndHeaders();
            let queryParams = new URLSearchParams();
            const requestMethod = String(method || 'GET').toUpperCase();
            const isDatasourceFetchRoute = /\/v1\/api\/datasources\/[^/?]+\/fetch(?:\?[^#]*)?$/.test(url);
            const pagingValues = String(dataSource?.paginationMode || '').toLowerCase() === 'client'
                ? null
                : resolvePagingValues(page, withPagingSize(paging, pageSize), cursor);
            const effectiveInputParameters = requestMethod === 'GET'
                ? (pagingValues?.cursor
                    ? Object.fromEntries(Object.entries(inputParameters || {}).filter(([key]) => key !== pagingValues.pageParamName && key !== pagingValues.sizeParamName))
                    : { ...(inputParameters || {}) })
                : withPagingInputs(inputParameters, pagingValues);
            // Merge filter into query string
            if (requestMethod === 'GET') {
                Object.entries(filter).forEach(([key, val]) => {
                    if (pagingValues?.cursor && (key === pagingValues.pageParamName || key === pagingValues.sizeParamName)) return;
                    if (val != null) queryParams.append(key, val);
                });
            }

            // Handle paging
            if (requestMethod === 'GET' && pagingValues) {
                const { pageParamName, sizeParamName, pageValue, sizeValue } = pagingValues;
                if (pageValue !== undefined) queryParams.append(pageParamName, pageValue);
                if (sizeValue != null) {
                    queryParams.append(sizeParamName, sizeValue);
                }
            }

            const body = {};
            url = applyParameters({url, headers, queryParams, body}, effectiveInputParameters);
            appendServiceTargetContext(queryParams);
            let payload = requestMethod !== 'GET' && isDatasourceFetchRoute
                ? buildDatasourceFetchPayload({
                    inputParameters: effectiveInputParameters,
                    filter,
                    pagingValues,
                    cache,
                    invocationId,
                })
                : body;
            if (invocationId) headers = {...(headers || {}), 'X-Forge-Invocation-Id': String(invocationId)};
            if (requestMethod === 'GET' && ifNoneMatch) headers = {...(headers || {}), 'If-None-Match': String(ifNoneMatch)};
            ({url, method, headers, queryParams, body: payload} = await applyRequestPreparation({
                url,
                method: requestMethod,
                headers,
                queryParams,
                body: payload,
            }));

            const finalUrl = appendQueryParams(url, queryParams);
            const request = {method: String(method || requestMethod).toUpperCase(), headers, ...(signal ? {signal} : {}), ...(fresh === true ? {cache:'no-store'} : {})};
            const requestSession=typeof headers?.get==='function' ? headers.get('Mcp-Session-Id') || ''
                : Object.entries(headers || {}).find(([name])=>name.toLowerCase()==='mcp-session-id')?.[1] || '';

            if (requestMethod !== 'GET' && isDatasourceFetchRoute) {
                request["body"] = JSON.stringify(payload);
                request.headers = {
                    ...headers,
                    "Content-Type": "application/json",
                };
            } else if (Object.keys(body).length > 0) {
                request["body"] = JSON.stringify(body);
            }
            const log = getLogger('connector');
            try { log.debug('[request]', { method, url: finalUrl, request }); } catch(_) {}
            if (bindingRetry && (bindingRetry.url !== finalUrl || bindingRetry.method !== request.method ||
                bindingRetry.body !== request.body || bindingRetry.session !== requestSession)) {
                throw Object.assign(new Error('The data request changed. Refresh the current view.'), {code:'request_superseded'});
            }
            // Request preparation can await a new transport. Check the original
            // intent and mounted owner here, after that final async boundary.
            bindingRetry?.check?.();
            const requestKey = requestMethod === 'GET' && !admitWriter && !signal && fresh !== true
                ? JSON.stringify({ url: finalUrl, headers: request.headers || {} })
                : '';
            if (requestKey && inFlightGetRequests.has(requestKey)) {
                return inFlightGetRequests.get(requestKey);
            }
            const recoverable = !bindingRetry && !admitWriter && isDatasourceFetchRoute && dataSourceRef && windowId &&
                requestSession && typeof recoverWindowBinding === 'function' &&
                new URL(finalUrl,'http://localhost').searchParams.get('cohort') === '1';
            const read = recoverable ? captureWindowRead(windowId, dataSourceRef) : null;
            const performRequest = (async () => {
                admitWriter?.();
                if (dataSourceRef) recordWindowPerfPhase('datasource-fetch-start',windowId);
                const started = Date.now();
                const resp = await fetch(finalUrl, request);
                if (responseInfo && typeof responseInfo === 'object') {
                    responseInfo.artifactHash = resp.headers?.get?.('X-Artifact-Hash') || '';
                    const artifactVersion = resp.headers?.get?.('X-Artifact-Version');
                    if (artifactVersion) responseInfo.artifactVersion = artifactVersion;
                    responseInfo.etag = resp.headers?.get?.('ETag') || '';
                }
                if (resp.status === 304 && ifNoneMatch && requestMethod === 'GET') return {notModified:true};
                if (!resp.ok) {
                    const err = await makeRequestError(resp, 'GET error');
                    notifyUnauthorized(err);
                    throw err;
                }
                const json = await readJSON(resp, request.method, started);
                try { log.debug('[response]', { url: finalUrl, status: resp.status }); } catch(_) {}
                return json;
            })();
            const completion=(async()=>{
                try {
                    return await performRequest;
                } catch (error) {
                    if (recoverable && !signal?.aborted &&
                        Number(error?.status)===403 && error?.code==='window_binding_required' && error?.scope==='window') {
                        if (requestKey && inFlightGetRequests.get(requestKey)===completion)inFlightGetRequests.delete(requestKey);
                        read?.check();
                        await recoverWindowBinding({windowId,signal,sessionId:requestSession,...(read ? {rebind:read.rebind} : {})});
                        if (signal?.aborted) throw new DOMException('The operation was aborted.','AbortError');
                        return get({filter,page,cursor,pageSize,inputParameters,cache,invocationId,signal,fresh,responseInfo,ifNoneMatch,bindingRetry:{
                            url:finalUrl, method:request.method, body:request.body, session:requestSession, check:read?.check,
                        }});
                    }
                    throw error;
                } finally {
                    if (requestKey && inFlightGetRequests.get(requestKey)===completion)inFlightGetRequests.delete(requestKey);
                }
            })();
            if (requestKey)inFlightGetRequests.set(requestKey,completion);
            return await completion;
        } catch (err) {
            logRejection(err);
            throw err;

        }
    }


    /**
     * POST
     */
    async function post({body = {}, inputParameters = {}}) {
        try {
            let {method, url, headers} = getUrlAndHeaders('POST');
            let queryParams = new URLSearchParams();

            // apply path/query/header/body parameters
            url = applyParameters({url, headers, queryParams, body}, inputParameters);
            appendServiceTargetContext(queryParams);
            ({url, method, headers, queryParams, body} = await applyRequestPreparation({
                url,
                method: String(method || 'POST').toUpperCase(),
                headers,
                queryParams,
                body,
            }));
            const finalUrl = appendQueryParams(url, queryParams);
            const log = getLogger('connector');
            try { log.debug('[request][POST]', { url: finalUrl, body }); } catch(_) {}
            const started = Date.now();
            const resp = await fetch(finalUrl, {
                method: String(method || 'POST').toUpperCase(),
                headers: {...headers, "Content-Type": "application/json"},
                body: JSON.stringify(body),
            });
            if (!resp.ok) {
                const err = await makeRequestError(resp, 'POST error');
                notifyUnauthorized(err);
                throw err;
            }
            const json = await readJSON(resp, method, started);
            try { log.debug('[response][POST]', { url: finalUrl, status: resp.status }); } catch(_) {}
            return json;
        } catch (err) {
            logRejection(err);
            throw err;

        }
    }


    /**
     * Patch
     */
    async function patch({body = {}, inputParameters = {}}) {
        try {
            let {method, url, headers} = getUrlAndHeaders('PATCH');
            let queryParams = new URLSearchParams();
            url = applyParameters({url, headers, queryParams, body}, inputParameters);
            appendServiceTargetContext(queryParams);
            ({url, method, headers, queryParams, body} = await applyRequestPreparation({
                url,
                method: String(method || 'PATCH').toUpperCase(),
                headers,
                queryParams,
                body,
            }));
            const finalUrl = appendQueryParams(url, queryParams);
            const started = Date.now();
            const resp = await fetch(finalUrl, {
                method: String(method || 'PATCH').toUpperCase(),
                headers: {...headers, "Content-Type": "application/json"},
                body: JSON.stringify(body),
            });
            if (!resp.ok) {
                const err = await makeRequestError(resp, 'PATCH error');
                notifyUnauthorized(err);
                throw err;
            }
            return await readJSON(resp, method, started);
        } catch (err) {
            logRejection(err);
            throw err;

        }
    }

    /**
     * Put
     */
    async function put({body = {}, inputParameters={}}) {
        try {
            let {method, url, headers} = getUrlAndHeaders('PUT');
            let queryParams = new URLSearchParams();
            url = applyParameters({url, headers, queryParams, body}, inputParameters);
            appendServiceTargetContext(queryParams);
            ({url, method, headers, queryParams, body} = await applyRequestPreparation({
                url,
                method: String(method || 'PUT').toUpperCase(),
                headers,
                queryParams,
                body,
            }));
            const finalUrl = appendQueryParams(url, queryParams);
            const started = Date.now();
            const resp = await fetch(finalUrl, {
                method: String(method || 'PUT').toUpperCase(),
                headers: {...headers, "Content-Type": "application/json"},
                body: JSON.stringify(body),
            });
            if (!resp.ok) {
                const err = await makeRequestError(resp, 'PUT error');
                notifyUnauthorized(err);
                throw err;
            }
            return await readJSON(resp, method, started);
        } catch (err) {
            logRejection(err);
            throw err;
        }
    }

    /**
     * DELETE
     */
    async function del({id}) {
        if (!id) {
            throw new Error("DELETE requires 'id'");
        }
        try {
            let {method, url, headers} = getUrlAndHeaders('DELETE');
            let queryParams = new URLSearchParams();
            if (url) url = `${url}/${id}`;
            appendServiceTargetContext(queryParams);
            ({url, method, headers, queryParams} = await applyRequestPreparation({
                url,
                method: String(method || 'DELETE').toUpperCase(),
                headers,
                queryParams,
                body: undefined,
            }));
            const finalUrl = appendQueryParams(url, queryParams);
            const started = Date.now();
            const resp = await fetch(finalUrl, {method: String(method || 'DELETE').toUpperCase(), headers});
            if (!resp.ok) {
                const err = await makeRequestError(resp, 'DELETE error');
                notifyUnauthorized(err);
                throw err;
            }
            return await readJSON(resp, method, started);
        } catch (err) {
            logRejection(err);
            throw err;
        }
    }

    return {
        request,
        get,
        patch,
        post,
        put,
        del,
        // you can add post/update/delete if needed...
    };
}

function useDataConnector(dataSource) {
    const {endpoints = {}, useAuth = () => ({}), targetContext = {}, services = {}} = useSetting();
    const auth = useAuth();
    return createDataConnector(dataSource, {
        endpoints,
        targetContext,
        auth,
        transport: services.dataConnectorTransport,
        prepareRequest: typeof services?.prepareDataConnectorRequest === 'function'
            ? services.prepareDataConnectorRequest
            : undefined,
    });
}

export default useDataConnector;
