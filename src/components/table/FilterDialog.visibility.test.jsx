import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal} from '@preact/signals-react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import FilterDialog from './FilterDialog.jsx';
import {ForgeThemeProvider,ForgeThemeBoundary} from '../ThemeBoundary.jsx';
import WindowContent from '../WindowContent.jsx';
import {SettingProvider} from '../../core/context/Setting.jsx';
import {getWindowContext} from '../../core/context/registry.js';
import {removeSignalsForKey} from '../../core/store/signals.js';
import library from '../../../testdata/table-source-binding/filters.json';
import pages from '../../../testdata/table-source-binding/filter-pages.json';
import '../../packs/blueprint/index.jsx';
let root,host;
beforeEach(()=>{globalThis.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});
const condition={source:'authorization',field:'principal.features',contains:'TYPE_FILTER'};
const field={id:'Type',label:'Type',options:[{value:1,label:'Standard'},{value:2,label:'Extended',visibleWhen:condition}],visibleWhen:condition};
const button=text=>[...document.querySelectorAll('button')].find(e=>e.textContent===text);

// Independent synthetic range predicates. Their wire IDs differ from their
// shared field, just as a typed reader's three comparison parameters do.
const comparisons = [
    {id:'Units', field:'units', optionLabel:'Units', label:'Units equal', operator:'equal', type:'number'},
    {id:'Few', field:'units', optionLabel:'Units', label:'Units at most', operator:'lte', type:'number'},
    {id:'Many', field:'units', optionLabel:'Units', label:'Units at least', operator:'gte', type:'number', visibleWhen:condition},
    {id:'Other', label:'Other', operator:'equal', type:'number'},
];
const mountComparison = async ({filter, mode='operatorSelector', features=['TYPE_FILTER'], theme='baseline', palette='light'}) => {
    const apply = vi.fn();
    const context = {dataSource:{filterMode:'server'}, signals:{authorization:signal({principal:{features}})}};
    await act(async()=>root.render(<ForgeThemeProvider themeId={theme} mode={palette}><ForgeThemeBoundary>
        <FilterDialog isOpen presentation="drawer" context={context} filter={filter} onClose={()=>{}}
            onApplyFilters={apply} filterSets={[{name:'quick',mode,template:comparisons}]}/>
    </ForgeThemeBoundary></ForgeThemeProvider>));
    return {apply, context};
};
it.each([['baseline','light'],['design-system-2','dark'],['synthetic','light']])(
    'selects a declared operator, keeps zero and preserves other filters in %s %s', async (theme, palette) => {
        const {apply} = await mountComparison({filter:{Many:0,Other:3},theme,palette});
        expect(button('Units')).toBeTruthy();
        expect(button('Units equal')).toBeUndefined();
        await act(async()=>button('Units').click());
        const select = document.querySelector('select[aria-label="Operator"]');
        expect(select.value).toBe('Many');
        expect([...select.options].map(option=>option.textContent)).toEqual([
            'Equals','Less than or equal to','Greater than or equal to',
        ]);
        await act(async()=>{select.value='Few';select.dispatchEvent(new Event('change',{bubbles:true}));});
        expect(document.querySelector('#forge-filter-Few').value).toBe('0');
        expect(apply).not.toHaveBeenCalled();
        await act(async()=>button('Apply').click());
        expect(apply.mock.calls[0][0].filter).toEqual({Few:0,Other:3});
    });

it.each([['baseline', 'light', 1440], ['design-system-2', 'dark', 1440], ['synthetic', 'light', 390]])(
    'selects individual options without Select all when the field opts in (%s %s %d)', async (theme, palette, width) => {
        const apply = vi.fn();
        const options = [{value: 'first', label: 'First'}, {value: 'second', label: 'Second'}];
        const filterSets = [{name: 'quick', template: [
            {id: 'restricted', label: 'Restricted choices', type: 'string[]', operator: 'in', options, suppressSelectAll: true},
            {id: 'ordinary', label: 'Ordinary choices', type: 'string[]', operator: 'in', options},
        ]}];
        const choiceLabels = () => [...document.querySelectorAll('.forge-drawer-choice-list label')];
        const choice = text => choiceLabels().find(label => label.textContent.trim() === text);
        vi.stubGlobal('innerWidth', width);
        try {
            await act(async () => root.render(<ForgeThemeProvider themeId={theme} mode={palette} componentSystem="shared">
                <ForgeThemeBoundary><FilterDialog isOpen presentation="drawer" context={{dataSource: {filterMode: 'server'}}}
                    onClose={() => {}} onApplyFilters={apply} filterSets={filterSets}/></ForgeThemeBoundary>
            </ForgeThemeProvider>));
            await act(async () => button('Restricted choices').click());
            expect(choiceLabels().map(label => label.textContent.trim())).toEqual(['First', 'Second']);
            await act(async () => choice('Second').click());
            expect(choice('Second').querySelector('input').checked).toBe(true);
            await act(async () => document.querySelector('[aria-label="Back to filters"]').click());
            await act(async () => button('Ordinary choices').click());
            expect(choiceLabels().map(label => label.textContent.trim())).toEqual(['Select all', 'First', 'Second']);
            await act(async () => choice('Select all').click());
            await act(async () => button('Apply').click());
            expect(apply.mock.calls[0][0].filter).toEqual({restricted: ['second'], ordinary: ['first', 'second']});
        } finally {
            vi.unstubAllGlobals();
        }
    });

it('keeps explicit drawer clear separate from Cancel, disabled queries and blank-field Apply',async()=>{
    const apply=vi.fn(), close=vi.fn();
    const set={name:'records', template:[{id:'amount',label:'Amount',type:'number'}]};
    const render=async(filter,count,disabled=false)=>act(async()=>root.render(
        <ForgeThemeProvider themeId="design-system-2"><ForgeThemeBoundary>
            <FilterDialog key={String(count)} isOpen presentation="drawer" onClose={close}
                onApplyFilters={apply} filterSets={[set]} filter={filter} clearAppliedCount={count} queryDisabled={disabled}/>
        </ForgeThemeBoundary></ForgeThemeProvider>));
    const clear=()=>button('Clear Applied Filters (1)');
    await render({amount:0},undefined);
    expect(clear()).toBeUndefined();
    expect(button('Clear filters')).toBeUndefined();
    await render({},0);
    expect(document.body.textContent).not.toContain('Clear Applied Filters');
    await render({amount:0},1,true);
    expect(clear()?.disabled).toBe(true);
    await act(async()=>clear().click());
    expect(close).not.toHaveBeenCalled();
    await render({amount:0},1);
    await act(async()=>button('Cancel').click());
    expect(close).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    await act(async()=>button('Amount').click());
    expect(clear()).toBeUndefined();
    const input=document.querySelector('#forge-filter-amount');
    await act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');
        input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await act(async()=>button('Apply').click());
    expect(apply).toHaveBeenCalledExactlyOnceWith({...set,filter:{}});
});

it('only offers visible operators, and Cancel discards the unsaved change', async()=>{
    const {apply}=await mountComparison({filter:{Few:1}, features:[]});
    await act(async()=>button('Units').click());
    const select = document.querySelector('select[aria-label="Operator"]');
    expect([...select.options].map(option=>option.value)).toEqual(['Units','Few']);
    await act(async()=>{select.value='Units';select.dispatchEvent(new Event('change',{bubbles:true}));});
    await act(async()=>button('Cancel').click());
    expect(apply).not.toHaveBeenCalled();
});

it('removes an open comparison as soon as it is no longer visible', async()=>{
    const {context,apply} = await mountComparison({filter:{Many:4,Other:1}});
    await act(async()=>button('Units').click());
    expect(document.querySelector('#forge-filter-Many')).toBeTruthy();
    await act(async()=>{context.signals.authorization.value={principal:{features:[]}};});
    expect(document.querySelector('#forge-filter-Many')).toBeNull();
    await act(async()=>button('Units').click());
    const select=document.querySelector('select[aria-label="Operator"]');
    expect([...select.options].map(option=>option.value)).toEqual(['Units','Few']);
    expect(apply).not.toHaveBeenCalled();
});

it.each([['operatorSelector',{Few:5,Many:1}],['fieldSelector',{Few:5}]])(
    'leaves combined bounds and ordinary drawers independently editable in %s', async(mode,filter)=>{
        await mountComparison({mode,filter});
        expect(button('Units')).toBeUndefined();
        expect(button('Units at most')).toBeTruthy();
        expect(button('Units at least')).toBeTruthy();
    });
it('hides an unexposed predicate and omits its previous value when applying',async()=>{
 const apply=vi.fn(),context={signals:{authorization:signal({principal:{features:[]}})}};
 await act(async()=>root.render(<FilterDialog isOpen context={context} onClose={()=>{}} filterSets={[{name:'quick',default:true,template:[{id:'Name',label:'Name'},field]}]} filter={{Name:'kept',Type:2}} onApplyFilters={apply}/>));
 expect(document.querySelector('#forge-filter-Type')).toBeNull();
 await act(async()=>button('OK').click());expect(apply.mock.calls[0][0].filter).toEqual({Name:'kept'});
});
it('responds to display-hint changes while open and retains unrelated draft values',async()=>{
 const apply=vi.fn(),authorization=signal({principal:{features:['TYPE_FILTER']}}),context={signals:{authorization}};
 await act(async()=>root.render(<FilterDialog isOpen context={context} onClose={()=>{}} filterSets={[{name:'quick',default:true,template:[{id:'Name',label:'Name'},field]}]} filter={{Name:'kept',Type:2}} onApplyFilters={apply}/>));
 expect(document.querySelector('#forge-filter-Type')).toBeTruthy();
 await act(async()=>{authorization.value={principal:{features:[]}};});
 expect(document.querySelector('#forge-filter-Type')).toBeNull();expect(document.querySelector('#forge-filter-Name').value).toBe('kept');
 await act(async()=>button('OK').click());expect(apply.mock.calls[0][0].filter).toEqual({Name:'kept'});
});
it('applies conditions to sets and options without submitting a hidden option',async()=>{
 const apply=vi.fn(),context={signals:{authorization:signal({principal:{features:[]}})}};
 const sets=[{name:'private',default:true,visibleWhen:condition,template:[{id:'Private',label:'Private'}]},{name:'public',template:[{...field,visibleWhen:undefined}]}];
 await act(async()=>root.render(<FilterDialog isOpen context={context} onClose={()=>{}} filterSets={sets} filter={{Type:2}} onApplyFilters={apply}/>));
 expect(document.querySelector('#forge-filter-Private')).toBeNull();expect([...document.querySelectorAll('#forge-filter-Type option')].map(o=>o.textContent)).toEqual(['All','Standard']);
 await act(async()=>button('OK').click());expect(apply.mock.calls[0][0].filter).toEqual({});
});

it.each(['light','dark'])('searches native checkbox choices and submits stable values only after Apply (%s)',async mode=>{
 const apply=vi.fn(),close=vi.fn();
 const options=[{value:11,label:'First record'},{value:22,label:'Second record with a deliberately long name'}];
 await act(async()=>root.render(<ForgeThemeProvider themeId="design-system-2" mode={mode}><ForgeThemeBoundary><FilterDialog isOpen presentation="drawer" onClose={close} onApplyFilters={apply} filterSets={[{name:'records',default:true,template:[{id:'recordIds',label:'Record name',field:'id',operator:'in',type:'number[]',options}]}]}/></ForgeThemeBoundary></ForgeThemeProvider>));
 await act(async()=>button('Record name').click());
 const group=document.querySelector('.forge-drawer-choice-list');
 const label=document.getElementById(group.getAttribute('aria-labelledby'));
 expect(group.getAttribute('role')).toBe('group');
 expect(label.matches('.forge-field-label > .forge-field-label__text')).toBe(true);
 expect(label.textContent).toBe('Options');
 const search=document.querySelector('input[aria-label="Search filter options"]');
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'Second');search.dispatchEvent(new Event('input',{bubbles:true}));});
 const checks=[...document.querySelectorAll('.forge-drawer-choice-list input[type=checkbox]')];
 expect(checks).toHaveLength(2); // Select all and the matching option.
 expect(document.querySelector('.forge-drawer-choice-label').textContent).toBe('Select all');
 await act(async()=>checks[1].click());expect(apply).not.toHaveBeenCalled();
 await act(async()=>button('Apply').click());expect(apply.mock.calls[0][0].filter).toEqual({recordIds:[22]});
 expect(close).toHaveBeenCalledOnce();
});

it('retains the legacy checkbox label composition outside DS2',async()=>{
 await act(async()=>root.render(<ForgeThemeProvider themeId="baseline"><ForgeThemeBoundary><FilterDialog isOpen presentation="drawer" onClose={()=>{}} onApplyFilters={()=>{}} filterSets={[{name:'records',default:true,template:[{id:'ids',label:'Record name',operator:'in',type:'number[]',options:[{value:1,label:'First record'}]}]}]}/></ForgeThemeBoundary></ForgeThemeProvider>));
 await act(async()=>button('Record name').click());
 expect(document.querySelector('.forge-drawer-choice-label')).toBeNull();
 expect([...document.querySelectorAll('label')].some(label=>label.textContent==='First record')).toBe(true);
});

it.each(['light','dark'])('uses the option source for Skeleton, retry, and preserved draft choices (%s)',async mode=>{
 const apply=vi.fn(),notify=vi.fn(),control=signal({loading:true,loaded:false}),input=signal({fetch:false});
 const choices={id:'ids',label:'Record name',operator:'in',type:'number[]',options:[],optionsDataSourceRef:'record_choices'};
 const fetchCollection=vi.fn(async()=>{control.value={loading:false,loaded:false,error:'Unavailable'};throw Error('Unavailable');});
 const source={signals:{control,input},handlers:{dataSource:{peekLoading:()=>control.peek().loading,fetchCollection}}};
 const context={Context:vi.fn(()=>source),handlers:{notifications:{show:notify}}};
 await act(async()=>root.render(<ForgeThemeProvider themeId="design-system-2" mode={mode}><ForgeThemeBoundary><FilterDialog isOpen context={context} presentation="drawer" onClose={()=>{}} onApplyFilters={apply} filterSets={[{name:'records',default:true,template:[choices]}]}/></ForgeThemeBoundary></ForgeThemeProvider>));
 await act(async()=>button('Record name').click());
 expect(document.querySelector('[aria-busy=true]')).toBeTruthy();
 expect(document.querySelectorAll('.forge-filter-options-skeleton__row')).toHaveLength(6);
 expect(document.querySelector('.forge-filter-options-skeleton').getAttribute('aria-hidden')).toBe('true');
 expect(document.querySelector('[role=status]').getAttribute('aria-label')).toBe('Loading filter options');
 expect(button('Apply').disabled).toBe(true);
 await act(async()=>{control.value={loading:false,loaded:false,error:'Unavailable'};});
 expect(document.querySelector('.forge-filter-options-skeleton')).toBeNull();
 expect(document.body.textContent).not.toContain('Unavailable');
 await act(async()=>{button('Try again').focus();button('Try again').click();});
 expect(document.activeElement).toBe(document.querySelector('input[aria-label="Search filter options"]'));
 expect(fetchCollection).toHaveBeenCalledWith(expect.objectContaining({result:'records',invocationId:expect.any(String),cache:{bypassCache:true}}));
 expect(notify).toHaveBeenCalledWith('Filter options could not be loaded. Please try again.',expect.objectContaining({intent:'danger',ttlMs:4000}));
 await act(async()=>{choices.options=[{value:7,label:'First record'},{value:9,label:'Second record'}];control.value={loading:false,loaded:true,error:null};});
 const checks=()=>[...document.querySelectorAll('.forge-drawer-choice-list input[type=checkbox]')];
 expect(checks()).toHaveLength(3);
 await act(async()=>checks()[1].click());
 expect(button('Apply').disabled).toBe(false);
 await act(async()=>{control.value={loading:true,loaded:true,error:null};});
 expect(document.querySelector('.forge-filter-options-skeleton')).toBeNull();
 expect(checks()[1].checked).toBe(true);expect(button('Apply').disabled).toBe(true);
 await act(async()=>document.querySelector('button[aria-label="Back to filters"]').click());
 expect(button('Apply').disabled).toBe(true);
 await act(async()=>button('Record name').click());
 expect(checks()[1].checked).toBe(true);
 await act(async()=>{control.value={loading:false,loaded:true,error:null};});
 await act(async()=>button('Apply').click());
 expect(apply.mock.calls[0][0].filter).toEqual({ids:[7]});
});

it('does not bind DS2 option loading or retry to a legacy drawer',async()=>{
 const context={Context:vi.fn(()=>{throw Error('DS2 option source must not bind');})};
 await act(async()=>root.render(<ForgeThemeProvider themeId="baseline"><ForgeThemeBoundary><FilterDialog isOpen context={context} presentation="drawer" onClose={()=>{}} onApplyFilters={()=>{}} filterSets={[{name:'records',default:true,template:[{id:'ids',label:'Record name',type:'number[]',operator:'in',options:[{value:1,label:'First record'}],optionsDataSourceRef:'record_choices'}]}]}/></ForgeThemeBoundary></ForgeThemeProvider>));
 await act(async()=>button('Record name').click());
 expect(context.Context).not.toHaveBeenCalled();
 expect(document.querySelector('.forge-filter-options-skeleton')).toBeNull();
 expect(document.body.textContent).toContain('First record');
});

it.each([
    ['design-system-2', 'light'],
    ['design-system-2', 'dark'],
    ['baseline', 'light'],
])('renders and applies live datasource choices without rewriting metadata (%s, %s)', async (themeId, mode) => {
    const control = signal({loaded: false});
    const collection = signal([]);
    const fetchCollection = vi.fn(() => { control.value = {loading: true, loaded: false}; });
    const context = {Context: vi.fn(() => ({signals: {collection, control}, handlers: {dataSource: {fetchCollection}}}))};
    const onApplyFilters = vi.fn();
    const field = {id: 'labels', label: 'Labels', operator: 'in', type: 'string[]', optionsDataSourceRef: 'label_choices'};
    const filterSets = [{name: 'records', default: true, template: [field]}];

    const render = isOpen => act(async () => root.render(
        <ForgeThemeProvider themeId={themeId} mode={mode}>
            <ForgeThemeBoundary>
                <FilterDialog isOpen={isOpen} context={context} presentation="drawer" filterSets={filterSets}
                    onClose={() => {}} onApplyFilters={onApplyFilters}/>
            </ForgeThemeBoundary>
        </ForgeThemeProvider>,
    ));
    await render(true);
    expect(fetchCollection).not.toHaveBeenCalled();
    await act(async () => button('Labels').click());
    expect(fetchCollection).toHaveBeenCalledOnce();
    expect(document.querySelector('[aria-label="Loading filter options"]')).toBeTruthy();

    await act(async () => {
        collection.value = [{value: 'Ref-A', label: 'Ref A'}, {value: 'ref-a', label: 'Lowercase ref A'}];
        control.value = {loading: false, loaded: true};
    });
    await act(async () => document.querySelector('button[aria-label="Back to filters"]').click());
    await act(async () => button('Labels').click());
    expect(fetchCollection).toHaveBeenCalledOnce();
    const row = [...document.querySelectorAll('.forge-drawer-option')].find(option => option.textContent === 'Ref A');
    expect(row).toBeTruthy();
    await act(async () => row.querySelector('input').click());
    await act(async () => button('Apply').click());
    expect(onApplyFilters.mock.calls[0][0].filter).toEqual({labels: ['Ref-A']});
    expect(field.options).toBeUndefined();
    await render(false);
    await render(true);
    await act(async () => button('Labels').click());
    expect(fetchCollection).toHaveBeenCalledTimes(2);
});

// Synthetic catalog shared with both native SDKs. A repeated branch across
// two pages is valid even though each book must have a distinct identity.
it.each([['design-system-2','light'], ['design-system-2','dark'], ['baseline','light']])(
    'shares a paged lookup between mapped drawer fields (%s, %s)', async (themeId, mode) => {
        const metadata = structuredClone(library);
        const windowId = 'shared-choices-' + themeId + mode;
        const requests = [];
        const transport = async ({dataSourceRef, options}) => {
            requests.push({ref:dataSourceRef, inputs:options.inputParameters, filter:options.filter});
            return dataSourceRef === 'catalog_choices'
                ? structuredClone(pages[options.inputParameters.skip / 2]) : {rows:[]};
        };
        const wait = async predicate => vi.waitFor(async () => {
            await act(async () => {});
            expect(Boolean(predicate()), String(predicate)).toBe(true);
        });
        const click = control => act(async () => control.click());
        const choices = () => [...document.querySelectorAll('.forge-drawer-choice-list label')];
        const labels = () => choices().map(el => el.textContent.trim());
        const readPages = () => requests.filter(r => r.ref === 'catalog_choices').map(r=>r.inputs);
        try {
            await act(async () => root.render(
                <SettingProvider endpoints={{}} services={{dataConnectorTransport:transport}}
                                 connectorConfig={{window:{service:{uri:'/window'}}}}>
                    <ForgeThemeProvider themeId={themeId} mode={mode}>
                        <ForgeThemeBoundary>
                            <WindowContent window={{windowId, windowKey:metadata.windowKey}} selectedMetadata={metadata}/>
                        </ForgeThemeBoundary>
                    </ForgeThemeProvider>
                </SettingProvider>
            ));
            const owner = getWindowContext(windowId).Context('books');
            await act(async () => owner.handlers.dataSource.setPage(3));
            const open = () => host.querySelector('button[title="Filter inventory"],button[aria-label="Filter inventory"],button[aria-label="Filter"]') || button('Filter');
            await wait(open);
            await click(open());
            await wait(()=>button('Book'));
            expect(readPages()).toEqual([]);
            await click(button('Book'));
            await wait(()=>choices().length>=2);
            expect(labels()).toEqual(['Select all','Estuary','Marsh','Tides']);
            expect(readPages()).toEqual([{skip:0,take:2},{skip:2,take:2}]);
            await click(choices()[1].querySelector('input'));
            await click(document.querySelector('button[aria-label="Back to filters"]'));
            await click(button('Branch'));
            expect(labels()).toEqual(['Select all','East','West']);
            await click(choices()[2].querySelector('input'));
            const before = requests.length;
            await click(button('Apply'));
            await wait(()=>requests.length>before);
            expect(requests.slice(before)).toEqual([
                {ref:'books', inputs:{offset:0,limit:25}, filter:{BookId:[13],BranchId:[8]}},
            ]);
            expect(readPages()).toHaveLength(2);
            expect(metadata.view.content.containers[1].table.filterSets).toEqual(library.view.content.containers[1].table.filterSets);
        } finally {
            await act(async () => root.render(null));
            removeSignalsForKey(windowId);
        }
    });


it('keeps a mapped draft guarded on failure and requires clearing a selection lost after retry', async () => {
    const apply = vi.fn();
    const control = signal({loaded:true});
    const collection = signal([{key:0, label:'Zero'}, {key:null, label:'Invalid'}, {key:4}, {label:'Missing'}]);
    const fetchCollection = vi.fn(async () => {});
    const source = {signals:{collection,control}, handlers:{dataSource:{fetchCollection,peekLoading:()=>false}}};
    const field = {id:'ids',label:'Records',type:'int[]',operator:'in',optionsDataSourceRef:'source',optionValueField:'key'};
    const click = element => act(async () => element.click());
    await act(async () => root.render(
        <FilterDialog isOpen presentation="drawer" context={{Context:()=>source}} filterSets={[{template:[field]}]}
                      filter={{ids:[4]}} onClose={()=>{}} onApplyFilters={apply}/>
    ));
    await click(button('Records'));
    const choices = () => [...document.querySelectorAll('.forge-drawer-choice-list label')];
    expect(choices().map(el => el.textContent.trim())).toEqual(['Select all', '4', 'Zero']);
    await click(choices()[2].querySelector('input'));
    await act(async () => {control.value={error:'Denied'};});
    expect(button('Apply').disabled).toBe(true);
    expect(choices()).toHaveLength(0);
    await click(button('Try again'));
    expect(fetchCollection).toHaveBeenLastCalledWith(expect.objectContaining({cache:{bypassCache:true}}));
    await act(async () => {
        collection.value=[{key:0,label:'Zero'}];
        control.value={loaded:true};
    });
    await click(button('Apply'));
    expect(apply).not.toHaveBeenCalled();
    await click(button('Clear selection'));
    await click(choices()[1].querySelector('input'));
    await click(button('Apply'));
    expect(apply.mock.calls[0][0].filter).toEqual({ids:[0]});
});
