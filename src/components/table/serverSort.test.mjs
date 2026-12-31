import assert from 'node:assert/strict';
import {requestServerTableSort} from './serverSort.js';

for (const dataSource of [
    {sortMode: 'server', service: {URL: '/legacy'}},
    {sortMode: 'server', backend: {kind: 'mcp_tool', method: 'CampaignPerformance'}},
]) {
    const calls = [];
    assert.equal(requestServerTableSort({
        dataSource,
        handlers: {dataSource: {setSort: (input) => calls.push(input)}},
        columnId: 'name',
        direction: 'desc',
    }), true);
    assert.deepEqual(calls, [{columnId: 'name', direction: 'desc', fetch: true}]);
}

const mappedCalls = [];
assert.equal(requestServerTableSort({
    dataSource: {
        sortMode: 'server',
        backend: {kind: 'mcp_tool'},
        sortMapping: {
            parameter: 'OrderBy',
            template: '{{field}}:{{direction}}',
            fields: {campaignId: 'campaign_id'},
        },
    },
    handlers: {dataSource: {setSort: (input) => mappedCalls.push(input)}},
    columnId: 'campaignId',
    direction: 'desc',
}), true);
assert.deepEqual(mappedCalls, [{
    columnId: 'campaignId',
    direction: 'desc',
    fetch: true,
    parameter: 'OrderBy',
    value: ['campaign_id:desc'],
}]);

const unknownCalls = [];
const contextual = {
    dataSource: {sortMode: 'server', backend: {kind:'mcp_tool'},
        sortMapping: {parameter: 'sort', template: '{{field}}:{{direction}}', fields: {quality: 'score'}, thenBy: ['id:{{direction}}']}},
    handlers: {dataSource: {setSort: () => assert.fail('authored sorts cannot fall through')}},
    columnId: 'quality', direction: 'desc',
};
const orders = [];
assert.equal(requestServerTableSort({...contextual, onApplySort: order => {orders.push(order); return true;}}), true);
assert.deepEqual(orders, [{columnId:'quality', direction:'desc', fetch:true, parameter:'sort', value:['score:desc','id:desc'], restoring:false}]);
assert.equal(requestServerTableSort({...contextual, onApplySort: () => false}), false);
assert.equal(requestServerTableSort({...contextual, onApplySort: () => null}), false);
assert.equal(requestServerTableSort({...contextual, columnId:'absent', onApplySort: () => assert.fail('unknown column')}), false);
assert.equal(requestServerTableSort({
    dataSource: {
        sortMode: 'server',
        backend: {kind: 'mcp_tool'},
        sortMapping: {parameter: 'OrderBy', template: '{{field}}:{{direction}}', fields: {campaignId: 'campaign_id'}},
    },
    handlers: {dataSource: {setSort: (input) => unknownCalls.push(input)}},
    columnId: 'unmappedField',
}), false);
assert.deepEqual(unknownCalls, []);

const clientCalls = [];
assert.equal(requestServerTableSort({
    dataSource: {sortMode: 'client', backend: {kind: 'mcp_tool'}},
    handlers: {dataSource: {setSort: (input) => clientCalls.push(input)}},
    columnId: 'name',
}), false);
assert.deepEqual(clientCalls, []);

console.log('serverSort ✓ backend and legacy server-sort interactions fetch; client sort stays local');

const tieBreakCalls = [];
assert.equal(requestServerTableSort({
    dataSource: {sortMode: 'server', backend: {kind: 'mcp_tool'},
        sortMapping: {parameter: 'OrderBy', template: '{{field}}:{{direction}}',
            fields: {created: 'created'}, thenBy: ['id:{{direction}}']}},
    handlers: {dataSource: {setSort: input => tieBreakCalls.push(input)}},
    columnId: 'created', direction: 'asc',
}), true);
assert.deepEqual(tieBreakCalls[0].value, ['created:asc', 'id:asc']);

const duplicateTieBreakCalls = [];
assert.equal(requestServerTableSort({
    dataSource: {sortMode: 'server', backend: {kind: 'mcp_tool'},
        sortMapping: {parameter: 'OrderBy', template: '{{field}}:{{direction}}',
            fields: {recommendationId: 'recommendationId'}, thenBy: ['recommendationId:{{direction}}']}},
    handlers: {dataSource: {setSort: input => duplicateTieBreakCalls.push(input)}},
    columnId: 'recommendationId', direction: 'asc',
}), true);
assert.deepEqual(duplicateTieBreakCalls[0].value, ['recommendationId:asc']);
