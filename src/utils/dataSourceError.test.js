import { describe, expect, it } from 'vitest';
import { formatDataSourceError, normalizeDataSourceError } from './dataSourceError.js';

describe('dataSourceError', () => {
    it('does not render response fragments from a host transport', () => {
        const cause = new SyntaxError("Unexpected token '<', \"<!doctype private\" is not valid JSON");
        const normalized = normalizeDataSourceError(cause);
        expect(normalized.raw).toBe(cause);
        expect(formatDataSourceError(normalized)).toBe('The data provider returned an invalid response.');
        expect(formatDataSourceError({status:401,message:cause.message})).toContain('sign in');
    });

    it('preserves auth status on normalized request errors', () => {
        const normalized = normalizeDataSourceError({
            message: 'GET error: 403 Forbidden',
            status: 403,
            statusText: 'Forbidden',
            isUnauthorized: true,
        });
        expect(normalized.status).toBe(403);
        expect(normalized.isUnauthorized).toBe(true);
        expect(normalized.message).toBe('GET error: 403 Forbidden');
        expect(String(normalized)).toBe('Access denied. You do not have permission to load this data.');
    });

    it('formats forbidden errors for generic UI surfaces', () => {
        const message = formatDataSourceError({
            message: 'GET error: 403 Forbidden',
            status: 403,
            statusText: 'Forbidden',
        });
        expect(message).toBe('Access denied. You do not have permission to load this data.');
    });

    it('formats unauthorized errors for generic UI surfaces', () => {
        const message = formatDataSourceError({
            message: 'GET error: 401 Unauthorized',
            status: 401,
            statusText: 'Unauthorized',
        });
        expect(message).toBe('Authentication required. Please sign in to continue.');
    });

    it('extracts validation messages without exposing backend JSON', () => {
        const message = formatDataSourceError({
            status: 500,
            message: 'GET error: 500 Internal Server Error: {"status":"error","data":[{"name":"secret draft"}],"violations":[{"Field":"ChannelsV2","Message":"Order must have at least one channel"}]}',
        });
        expect(message).toBe('Order must have at least one channel');
        expect(message).not.toContain('{');
    });
});

it('keeps the server scoped code and recoverable message through repeated normalization',()=>{
 const error=normalizeDataSourceError({status:403,code:'datasource_denied',scope:'dataset',message:'Denied'});
 expect(error.code).toBe('datasource_denied');expect(error.isUnauthorized).toBe(false);expect(formatDataSourceError(error)).toContain('Adjust the filters or retry');
});

it('keeps terminal window binding recovery distinct from denials after repeated normalization', () => {
    const failure = {status: 403, code: 'window_binding_required', scope: 'window', message: 'opaque response detail'};
    const diagnostic = 'The window connection is no longer current. Try again to reconnect.';
    const normalized = normalizeDataSourceError(failure);

    expect(normalized).toMatchObject({status: 403, code: failure.code, scope: failure.scope, isUnauthorized: true});
    expect(formatDataSourceError(failure)).toBe(diagnostic);
    expect(formatDataSourceError(normalized)).toBe(diagnostic);
    expect(formatDataSourceError({...failure, scope: 'dataset'})).toBe('Access denied. You do not have permission to load this data.');
    expect(formatDataSourceError({...failure, code: 'resource_denied'})).toBe('Access denied. You do not have permission to load this data.');
});
