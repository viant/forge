import assert from 'node:assert/strict';
import {quickSearchFields, updateQuickSearch} from './QuickSearch.jsx';
import {buildSetFilterSignal} from '../../../hooks/dataSource.js';
const state = {filter:{Status:'Active',Name:'old'},page:3};
const context={signals:{input:{peek:()=>state}},handlers:{dataSource:{
 setFilter:({filter})=>{Object.assign(state,buildSetFilterSignal(state,filter,'server'));},setPage:page=>{Object.assign(state,{page,fetch:false});}
}}};
updateQuickSearch(context,'Name','Record 2');
assert.deepEqual(state,{filter:{Status:'Active',Name:'Record 2'},page:1,fetch:true});
updateQuickSearch(context,'Name','');
assert.deepEqual(state,{filter:{Status:'Active'},page:1,fetch:true});
const binding = {parameter: 'SearchFields', columns: ['name', 'contact', 'city']};
const fields = quickSearchFields([{id: 'name'}, {id: 'contact'}, {id: 'city', visible: false}, {id: 'actions'}], binding);
assert.deepEqual(fields, ['name', 'contact']);
state.page = 4;
updateQuickSearch(context, 'Search', '  100% North  ', binding.parameter, fields);
assert.deepEqual(state, {filter: {Status: 'Active', Search: '  100% North  ', SearchFields: ['name', 'contact']}, page: 1, fetch: true});
updateQuickSearch(context, 'Search', '', binding.parameter, fields);
assert.deepEqual(state, {filter: {Status: 'Active'}, page: 1, fetch: true});
assert.deepEqual(buildSetFilterSignal({filter:{Status:'Active'},page:4,sort:[{field:'id',direction:'desc'}]}, {Status:'Paused'},'server'),
 {filter:{Status:'Paused'},page:1,sort:[{field:'id',direction:'desc'}],fetch:true},'dialog Apply or Clear resets page while retaining sort');
assert.deepEqual(buildSetFilterSignal({filter:{Status:'Active'},page:4},{},'client'),{filter:{},page:1,fetch:false},'client filter clearing also resets page without remote fetch');
const definitions=[
    {name:'Search',in:'filter',location:'Search'},
    {name:'SearchFields',in:'filter',location:'SearchFields',codec:{name:'string[]'}},
    {name:'Min',in:'filter',location:'MinPrice',codec:{name:'number'}},
    {name:'Scope',in:'filter',location:'Scope'},
    {name:'RecordId',in:'input',location:'RecordId'},
];
const materialized={
    filter:{Search:'Pine',SearchFields:['name','city'],MinPrice:'0',Scope:'row',RecordId:17},
    parameters:Object.freeze({Search:'Pine',SearchFields:['name','city'],Min:0,Scope:'explicit',RecordId:17}),
};
assert.deepEqual(buildSetFilterSignal(materialized,{},'server',definitions).parameters,{Scope:'explicit',RecordId:17});
assert.deepEqual(buildSetFilterSignal(materialized,{...materialized.filter,Search:'Oak'},'server',definitions).parameters,
    {SearchFields:['name','city'],Min:0,Scope:'explicit',RecordId:17});
assert.equal(buildSetFilterSignal(materialized,{},'client',definitions).parameters,materialized.parameters);
assert.equal(buildSetFilterSignal(materialized,materialized.filter,'server',definitions).parameters,materialized.parameters);
console.log('QuickSearch preserves other filters and filter Apply/Clear resets paging for server and client modes.');
