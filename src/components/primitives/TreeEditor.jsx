import StudioIcon from '../Icon.jsx';
import React from 'react';
import {Button, Checkbox, InputGroup} from '@blueprintjs/core';
import EmptyState from '../EmptyState.jsx';
import TargetingChoiceList, {TargetingChoicesContext} from '../TargetingChoiceList.jsx';
import {DrawerTreeChoicesContext} from '../TreeBrowser.jsx';
import {formFieldValue} from '../../runtime/formFieldValue.js';
import {useSignals} from '@preact/signals-react/runtime';
import {resolveSelector, setSelector} from '../../utils/selector.js';
import {toggleTreeSelection} from './workflowModels.js';
import {completeTreeSelection, cycleLeafTreeSelection, inheritedTreeSelection, leafCycleStates, leafSelectionIndex, leafTreeSelection, matchesTreeSearch, projectTreeDraftRows, protectTreeSelection, treeDisabledIds, setAllTreeSelection, treeSelectionView, updateLeafTreeSelection, updateTreeSelection} from './treeEditorSelection.js';
import MutationCommand from './MutationCommand.jsx';
import TargetingValueRow from './TargetingValueRow.jsx';
import {useTreeEditorChildren} from './useTreeEditorChildren.js';

function TreeNodes({nodes, spec, selected, excluded, onToggle, descendants, expanded, onExpand, selectionView, inherited, lazy, pending, disabledIds, drawerDirection, targetingRows, level = 0}) {
  return (nodes || []).map((node) => {
    const id = String(resolveSelector(node, spec.identityField || 'id') ?? '');
    const children = resolveSelector(node, spec.childrenField || 'children') || [];
    const branch = lazy.branches.get(id);
    const canLoad = spec.lazyChildren && resolveSelector(node, spec.lazyChildren.hasChildrenField) === true;
    const open = expanded.has(id);
    const descendantIDs = descendants.get(id) || [];
    const modes = selectionView?.byId.get(id);
    const state = inherited?.states.get(id);
    const included = state ? state.effective === 'include' : selected.includes(id);
    const ignored = state ? state.effective === 'exclude' : excluded.includes(id);
    const cycle = spec.selectionPolicy?.leafSelection?.cycleIncludeExclude === true;
    const canInclude = !selectionView || ((modes?.include || (cycle && modes?.exclude)) && (!state || state.include));
    const canExclude = !selectionView || (modes?.exclude && (!state || state.exclude));
    const label = String(resolveSelector(node, spec.labelField || 'name') ?? id);
    const selection = included ? 'include' : ignored ? 'exclude' : null;
    const branchControl = canLoad || (children.length > 0 && spec.collapsible !== false);
    return (
      <div key={id} className="forge-tree-editor__node" style={{'--forge-tree-depth': level}}>
        {targetingRows ? <TargetingValueRow label={label} selection={selection} canTarget={canInclude}
          canExclude={spec.selectionMode === 'includeExclude' && canExclude}
          mixed={state?.mixedInclude || state?.mixedExclude}
          disabled={pending || disabledIds?.has(id)} expanded={open}
          onExpand={branchControl ? () => onExpand(id, node) : undefined}
          onChange={next => onToggle(id, Boolean(next), next ?? selection)}/> :
        <div className="forge-tree-editor__choice">
          {canLoad || (children.length && spec.collapsible !== false) ? <Button minimal small icon={typeof (open ? 'chevron-down' : 'chevron-right') === "string" && (open ? 'chevron-down' : 'chevron-right') ? <StudioIcon name={open ? 'chevron-down' : 'chevron-right'} className="bp6-icon"/> : (open ? 'chevron-down' : 'chevron-right')} aria-label={`${open ? 'Collapse' : 'Expand'} ${String(resolveSelector(node, spec.labelField || 'name') ?? id)}`} aria-expanded={open} onClick={() => onExpand(id, node)}/> : null}
          <Checkbox className={drawerDirection && included ? 'forge-targeting-selected forge-targeting-selected--' + drawerDirection : undefined} disabled={pending || disabledIds?.has(id) || !canInclude} checked={included} indeterminate={(cycle && ignored) || (!included && (state?.mixedInclude ?? (!spec.lazyChildren && descendantIDs.some(key => selected.includes(key)))))} title={cycle && ignored ? 'Excluded' : undefined} data-selection={cycle ? state?.effective || (state?.mixedInclude ? 'partial' : 'none') : undefined} label={String(resolveSelector(node, spec.labelField || 'name') ?? id)} onChange={(event) => onToggle(id, event.currentTarget.checked, 'include')}>
            {drawerDirection && included && <StudioIcon name={drawerDirection === 'exclude' ? 'lucide:x' : 'lucide:check'}
              size={16} aria-hidden="true" className="forge-targeting-selected__mark"/>}
          </Checkbox>
          {!spec.selectionPolicy?.leafSelection && spec.selectionMode === 'includeExclude' ? <Checkbox disabled={pending || disabledIds?.has(id) || !canExclude} checked={ignored} indeterminate={!ignored && (state?.mixedExclude ?? (!spec.lazyChildren && descendantIDs.some(key => excluded.includes(key))))} label={`Exclude ${String(resolveSelector(node, spec.labelField || 'name') ?? id)}`} onChange={(event) => onToggle(id, event.currentTarget.checked, 'exclude')}/> : null}
        </div>}
        {open && branch?.loading ? <div role="status">Loading children…</div> : null}
        {open && branch?.error ? <div role="alert">{branch.error} <Button small disabled={pending} onClick={() => lazy.load(node)}>Retry</Button></div> : null}
        {children.length && (open || (spec.collapsible === false && !canLoad)) ? <div className="forge-tree-editor__children"><TreeNodes nodes={children} spec={spec} selected={selected} excluded={excluded} onToggle={onToggle} descendants={descendants} expanded={expanded} onExpand={onExpand} selectionView={selectionView} inherited={inherited} lazy={lazy} pending={pending} disabledIds={disabledIds} drawerDirection={drawerDirection} targetingRows={targetingRows} level={level + 1}/></div> : null}
      </div>
    );
  });
}

export default function TreeEditor({container, context}) {
  useSignals();
  const drawerDirection = React.useContext(DrawerTreeChoicesContext);
  const targeting = React.useContext(TargetingChoicesContext);
  const spec = container.treeEditor || {};
  const dataContext = context.Context?.(spec.dataSourceRef || container.dataSourceRef) || context;
  const roots = dataContext?.signals?.collection?.value || EMPTY_TREE;
  const form = dataContext?.handlers?.dataSource?.getFormData?.() || dataContext?.signals?.form?.value || {};
  const sourceSelected = resolveSelector(form, spec.selectedField || 'selectedIds') || [];
  const sourceExcluded = resolveSelector(form, spec.excludedField || 'excludedIds') || [];
  const draftRows = spec.selectionPolicy?.draftRows;
  const disabledField = spec.selectionPolicy?.disabledIdsField;
  const disabledValues = disabledField ? formFieldValue(dataContext, disabledField) : null;
  const disabledIds = React.useMemo(() => treeDisabledIds(disabledValues), [disabledValues]);
  const startingSelection = React.useRef(null);
  const [selected, setSelected] = React.useState(() => sourceSelected.map(String));
  const [excluded, setExcluded] = React.useState(() => sourceExcluded.map(String));
  const [dirty, setDirty] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [pendingAll, setPendingAll] = React.useState(false);
  const [allError, setAllError] = React.useState('');
  const searchFilterField = spec.selectionPolicy?.searchFilterField;
  const searchInput = searchFilterField && dataContext?.signals?.input?.value;
  const searchControl = searchFilterField && dataContext?.signals?.control?.value;
  const remoteQuery = searchFilterField && resolveSelector(searchInput?.filter, searchFilterField);
  const searchActive = searchFilterField ? typeof remoteQuery === 'string' && remoteQuery.trim() !== '' : query.trim() !== '';
  const canActOnTree = !searchFilterField || (searchControl?.loaded === true && !searchControl.loading &&
    !searchControl.stale && !searchControl.error && !searchControl.inactive && !searchInput?.fetch && !searchInput?.refresh);
  const lazy = useTreeEditorChildren(spec, context, dataContext, roots, query);
  const {nodes} = lazy;
  const {descendants, initiallyExpanded} = React.useMemo(() => {
    const result = new Map();
    const open = new Set();
    const inheritSelection = spec.selectionPolicy?.inheritSelection;
    const visit = (items, depth) => (items || []).flatMap((node) => {
      const id = String(resolveSelector(node, spec.identityField || 'id') ?? '');
      const children = resolveSelector(node, spec.childrenField || 'children') || [];
      const shouldExpand = spec.initialExpandedField
        ? resolveSelector(node, spec.initialExpandedField) === true
        : depth < Number(spec.defaultExpandedDepth || 1);
      if (shouldExpand) open.add(id);
      const nested = visit(children, depth + 1);
      result.set(id, inheritSelection ? [] : nested.map((entry) => entry.id));
      if (inheritSelection) return [];
      return [{id}, ...nested];
    });
    visit(nodes, 0);
    return {descendants: result, initiallyExpanded: open};
  }, [nodes, spec.childrenField, spec.identityField, spec.defaultExpandedDepth, spec.initialExpandedField, spec.selectionPolicy?.inheritSelection]);
  const [expanded, setExpanded] = React.useState(initiallyExpanded);
  const followExpansion = spec.selectionPolicy?.openedBranchesOnly === true && !spec.lazyChildren;
  const rootParameters = followExpansion ? dataContext?.signals?.input?.value?.parameters : null;
  const expansionScope = React.useMemo(() => followExpansion ? {
    initial: query.trim() || spec.collapsible === false ? new Set(descendants.keys()) : initiallyExpanded,
  } : null, [followExpansion, initiallyExpanded, descendants, query, spec.collapsible, remoteQuery, rootParameters, dataContext]);
  React.useEffect(() => {
    if (!spec.lazyChildren) setExpanded(expansionScope?.initial || initiallyExpanded);
  }, [initiallyExpanded, expansionScope, spec.lazyChildren]);
  React.useEffect(() => { if (spec.lazyChildren) setExpanded(new Set()); }, [lazy.scope, spec.lazyChildren]);
  const [visits, setVisits] = React.useState(null);
  const openedBranches = followExpansion
    ? (visits?.scope === expansionScope ? visits.ids : expansionScope.initial) : null;
  const filteredNodes = React.useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return nodes;
    const filter = (items, parentMatches = false) => (items || []).map((node) => {
      const matches = parentMatches || matchesTreeSearch(node, spec, normalized);
      const sourceChildren = resolveSelector(node, spec.childrenField || 'children');
      if (!Array.isArray(sourceChildren)) return matches ? node : null;
      const children = filter(sourceChildren, Boolean(spec.lazyChildren && matches));
      return matches || children.length ? setSelector(node, spec.childrenField || 'children', children) : null;
    }).filter(Boolean);
    return filter(nodes);
  }, [nodes, query, spec.childrenField, spec.labelField, spec.searchFields, spec.lazyChildren]);
  const leafPolicy = spec.selectionPolicy?.leafSelection;
  const cycle = leafPolicy?.cycleIncludeExclude === true;
  const fullSelectionView = React.useMemo(() => spec.selectionPolicy?.inheritSelection || leafPolicy
    ? treeSelectionView(nodes, spec, dataContext, '', openedBranches) : null, [nodes, spec, dataContext, leafPolicy, openedBranches]);
  const leafIndex = React.useMemo(() => leafPolicy ? leafSelectionIndex(fullSelectionView, cycle) : null, [leafPolicy, fullSelectionView, cycle]);
  const selectionView = React.useMemo(() => spec.selectionPolicy
    ? (!query.trim() && fullSelectionView) || treeSelectionView(filteredNodes, spec, dataContext, query, openedBranches) : null,
  [filteredNodes, spec, dataContext, query, fullSelectionView, openedBranches]);
  const inherited = React.useMemo(() => fullSelectionView && {
    view: fullSelectionView,
    states: cycle ? leafCycleStates(leafIndex, selected, excluded, disabledIds)
      : leafIndex ? leafTreeSelection(leafIndex, selected, disabledIds) : inheritedTreeSelection(fullSelectionView, selected, excluded),
  }, [fullSelectionView, leafIndex, selected, excluded, disabledIds, cycle]);
  React.useEffect(() => { if (!followExpansion && !spec.lazyChildren && query.trim()) setExpanded(new Set(descendants.keys())); }, [query, descendants, spec.lazyChildren, followExpansion]);
  const sourceSignature = JSON.stringify([sourceSelected, sourceExcluded]);
  React.useEffect(() => {
    if (dirty) return;
    setSelected(sourceSelected.map(String));
    setExcluded(sourceExcluded.map(String));
    startingSelection.current = {
      selected: sourceSelected.map(String),
      excluded: sourceExcluded.map(String),
      ...(draftRows?.field && {rows: resolveSelector(form, draftRows.field)}),
    };
  }, [dirty, sourceSignature, draftRows?.field]);
  const publishSelection = (values, restoreRows = false, view = fullSelectionView || selectionView) => {
    values = protectTreeSelection(values, selected, excluded, disabledIds);
    setSelected(values.selected);
    setExcluded(values.excluded);
    if (!spec.selectionPolicy?.bindDraft) return;
    const handler = dataContext?.handlers?.dataSource;
    const draft = handler?.getFormData?.() || {};
    const withIncluded = setSelector(draft, spec.selectedField || 'selectedIds', values.selected);
    const selection = setSelector(withIncluded, spec.excludedField || 'excludedIds', values.excluded);
    const next = draftRows?.field && draftRows.projection?.length
      ? setSelector(selection, draftRows.field, restoreRows && !disabledIds?.size ? values.rows || []
        : projectTreeDraftRows(view, values, resolveSelector(draft, draftRows.field), draftRows.projection))
      : selection;
    handler?.setEditedFormData?.({values: next});
  };
  const actOnShown = action => {
    if (pendingAll || !canActOnTree) return;
    setDirty(true);
    publishSelection(updateTreeSelection(selectionView, selected, excluded, action, inherited, disabledIds));
  };
  const actOnAll = async side => {
    if (pendingAll || !canActOnTree) return;
    setAllError('');
    if (!side) {
      setDirty(true);
      publishSelection({selected: [], excluded: []});
      return;
    }
    let view = selectionView;
    if (spec.lazyChildren) {
      setPendingAll(true);
      try {
        const complete = await completeTreeSelection(filteredNodes, view, spec, dataContext, query, side, lazy.load);
        if (!lazy.isCurrent()) return;
        if (disabledField) {
          const current = treeDisabledIds(formFieldValue(dataContext, disabledField));
          if ((current?.size || 0) !== (disabledIds?.size || 0) || [...(current || [])].some(id => !disabledIds?.has(id))) return;
        }
        if (!complete) {
          const failure = [...lazy.branches.values()].find(branch => branch.error);
          setAllError(failure?.error || 'Could not load all targeting values.');
          return;
        }
        view = treeSelectionView(complete, spec, dataContext, query);
      } finally {
        setPendingAll(false);
      }
    }
    setDirty(true);
    publishSelection(setAllTreeSelection(view, selected, excluded, side, disabledIds, cycle), false, view);
  };
  const toggle = (id, checked, mode) => {
    if (disabledIds?.has(id)) return;
    if (cycle) {
      const mode = selectionView.byId.get(id);
      if (!mode?.include && !mode?.exclude) return;
      setDirty(true);
      publishSelection(cycleLeafTreeSelection(inherited.states.get(id), selected, excluded));
      return;
    }
    if (leafPolicy) {
      if (!selectionView.byId.get(id)?.include) return;
      setDirty(true);
      publishSelection({selected: updateLeafTreeSelection(inherited.states, selected, {id, checked, mode}), excluded: []});
      return;
    }
    if (selectionView) {
      actOnShown({id, checked, mode});
      return;
    }
    setDirty(true);
    if (mode === 'exclude') {
      setExcluded((current) => toggleTreeSelection(nodes, current, id, checked, spec));
      if (checked) setSelected((current) => toggleTreeSelection(nodes, current, id, false, spec));
    } else {
      setSelected((current) => toggleTreeSelection(nodes, current, id, checked, spec));
      if (checked) setExcluded((current) => toggleTreeSelection(nodes, current, id, false, spec));
    }
  };
  const reset = () => {
    const initial = spec.selectionPolicy?.bindDraft && startingSelection.current;
    publishSelection(initial || {selected: sourceSelected.map(String), excluded: sourceExcluded.map(String)}, Boolean(initial));
    setDirty(false);
  };
  const hasShownSelection = selectionView && [...selected, ...excluded].some(id => !disabledIds?.has(id) && selectionView.byId.has(id));
  const hasSelectableShown = selectionView && [...selectionView.byId.values()].some(node => !disabledIds?.has(node.id) && (node.include || node.exclude));
  const toggleExpanded = (id, node) => {
    if (pendingAll) return;
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      if (openedBranches && !openedBranches.has(id)) {
        setVisits({scope: expansionScope, ids: new Set([...openedBranches, id])});
      }
      lazy.load(node);
    }
    setExpanded(next);
  };
  const stageRows = React.useRef(null);
  stageRows.current = (rows, side, seed) => {
    if (!draftRows || !canActOnTree || rows.some(row => !row.allowed[side])) throw new Error('The targeting values are not ready.');
    const ids = rows.map(row => row.id);
    const view = {byId: new Map(rows.map(row => [row.id, {row: row.record}]))};
    const next = setSelector(seed ? {...form, ...seed} : form, spec.selectedField || 'selectedIds',
      [...new Set([...(seed?.appliedFamilies || []), ...ids])]);
    dataContext.handlers.dataSource.setEditedFormData?.({
      values: setSelector(next, draftRows.field, projectTreeDraftRows(view,
        {selected: ids, excluded: []}, [], draftRows.projection)),
    });
  };
  React.useLayoutEffect(() => {
    if (targeting) return targeting.registerStage((rows, side, seed) => stageRows.current(rows, side, seed));
  }, [targeting]);
  if (targeting) {
    const views = Object.fromEntries(targeting.allowed.map(side => [side, targeting.treeSpecs
      ? treeSelectionView(filteredNodes, targeting.treeSpecs[side], dataContext, query.trim()) : selectionView]));
    const choiceRows = items => (items || []).map(node => {
      const id = String(resolveSelector(node, spec.identityField || 'id') ?? '');
      const name = String(resolveSelector(node, spec.labelField || 'name') ?? id);
      const children = choiceRows(resolveSelector(node, spec.childrenField || 'children'));
      const branch = lazy.branches.get(id);
      const aliases = Array.isArray(node.siteIds) && node.siteIds.length ? node.siteIds : [id];
      return {
        id, label: name, record: node, children,
        selection: aliases.map(value => ({...node, id: value, value, label: name})),
        branch: Boolean(children.length || (spec.lazyChildren && resolveSelector(node, spec.lazyChildren.hasChildrenField) === true)),
        loading: branch?.loading, error: branch?.error,
        allowed: Object.fromEntries(targeting.allowed.map(side => [side,
          canActOnTree && !(targeting.seeds?.[side]?.appliedFamilies?.includes(id) ?? disabledIds?.has(id))
          && views[side]?.byId.get(id)?.include === true])),
      };
    });
    return <TargetingChoiceList choices={targeting} rows={choiceRows(filteredNodes)}
      pending={!canActOnTree && !searchControl?.error}
      error={searchControl?.error && 'Could not load targeting values.'}
      retry={() => dataContext.handlers.dataSource.fetchCollection?.({})}
      expand={row => lazy.load(row.record)}/>;
  }
  const isEmpty = !nodes.length;
  const allActions = (!leafPolicy || cycle) && spec.selectionPolicy?.allActions === true;
  if (isEmpty && !allActions) return <EmptyState icon="lucide:git-compare" title={spec.emptyMessage || 'No options available'}/>;
  return (
    <div className="forge-tree-editor" data-forge-primitive="treeEditor">
      {!searchFilterField && spec.searchable !== false ? <InputGroup leftIcon={<StudioIcon name={"search"} className="bp6-icon"/>} value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search options" aria-label="Search tree options"/> : null}
      {allActions ? <div className="forge-tree-editor__actions">
        <Button disabled={pendingAll || !canActOnTree || (!selected.some(id => !disabledIds?.has(id)) && !excluded.some(id => !disabledIds?.has(id)))} onClick={() => actOnAll()}>Clear All</Button>
        <Button disabled={pendingAll || !canActOnTree || !filteredNodes.length} onClick={() => actOnAll('include')}>Target All</Button>
        {spec.selectionMode === 'includeExclude' ? <Button disabled={pendingAll || !canActOnTree || !filteredNodes.length} onClick={() => actOnAll('exclude')}>Exclude All</Button> : null}
      </div> : null}
      {pendingAll ? <div role="status">Loading targeting values…</div> : null}
      {allError ? <div role="alert">{allError}</div> : null}
      {!leafPolicy && spec.selectionPolicy?.shownActions ? <div className="forge-tree-editor__actions">
        <Button disabled={!canActOnTree || !hasShownSelection} onClick={() => actOnShown({kind: 'clearShown'})}>Clear All Shown</Button>
        <Button disabled={!canActOnTree || !searchActive || !hasSelectableShown} onClick={() => actOnShown({kind: 'selectShown'})}>Select All Shown</Button>
      </div> : null}
      {isEmpty ? <EmptyState icon="lucide:git-compare" title={spec.emptyMessage || 'No options available'}/> :
        <div className="forge-tree-editor__nodes"><TreeNodes nodes={filteredNodes} spec={spec} selected={selected} excluded={excluded} onToggle={toggle} descendants={descendants} expanded={expanded} onExpand={toggleExpanded} selectionView={selectionView} inherited={inherited} lazy={lazy} pending={pendingAll} disabledIds={disabledIds} drawerDirection={drawerDirection}
          targetingRows={container.role === 'targeting-value-tree' && !leafPolicy && !drawerDirection}/></div>}
      <div className="forge-tree-editor__actions">
        <Button disabled={pendingAll || !dirty} onClick={reset}>Reset</Button>
        {spec.mutation ? <MutationCommand command={{...spec.mutation, label: 'Save selection', intent: 'primary'}} context={dataContext} disabled={pendingAll || !dirty} extras={{selectedIds: selected, excludedIds: excluded}} onSettled={({status}) => { if (status === 'succeeded') setDirty(false); }}/> : null}
      </div>
    </div>
  );
}

const EMPTY_TREE = [];
