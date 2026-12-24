import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {resolveSelector, resolveSelectorParts, setSelector} from '../../utils/selector.js';
import {snapshotResourceValue} from './resourceModel.js';

export function matchesTreeSearch(row, spec, search) {
  if (!search) return true;
  if (String(resolveSelector(row, spec.labelField || 'name') ?? '').toLowerCase().includes(search)) return true;
  return spec.searchFields?.some(field => {
    const value = resolveSelector(row, field);
    return (typeof value === 'string' || typeof value === 'number') && String(value).toLowerCase().includes(search);
  }) ?? false;
}

function isRowPredicate(condition) {
  if (!condition || condition.dataSourceRef) return false;
  const children = [...(condition.all ?? []), ...(condition.any ?? []), ...(condition.not ? [condition.not] : [])];
  return children.length ? children.every(isRowPredicate) : condition.source?.toLowerCase() === 'row';
}

export function treeDisabledIds(values) {
  if (!Array.isArray(values) || !values.length) return null;
  const ids = new Set();
  for (const value of values) {
    if (typeof value === 'string' || Number.isFinite(value)) ids.add(String(value));
  }
  return ids.size ? ids : null;
}

function retainDisabledIds(next, previous, disabled) {
  const previousIds = new Set(previous), nextIds = new Set(next);
  const changed = next.some(id => disabled.has(id) && !previousIds.has(id)) ||
    previous.some(id => disabled.has(id) && !nextIds.has(id));
  if (!changed) return next;
  return [...previous.filter(id => disabled.has(id) || nextIds.has(id)),
    ...next.filter(id => !disabled.has(id) && !previousIds.has(id))];
}

export function protectTreeSelection(next, selected, excluded, disabled) {
  if (!disabled?.size) return next;
  return {...next, selected: retainDisabledIds(next.selected, selected, disabled),
    excluded: retainDisabledIds(next.excluded, excluded, disabled)};
}

export function treeSelectionView(nodes, spec, context, query, openedBranches) {
  const byId = new Map();
  const policy = spec.selectionPolicy;
  const search = query.trim().toLowerCase();
  const canInclude = isRowPredicate(policy.includeWhen);
  const canExclude = isRowPredicate(policy.excludeWhen);
  const visit = rows => (rows || []).map(row => {
    const id = String(resolveSelector(row, spec.identityField || 'id') ?? '');
    const matches = matchesTreeSearch(row, spec, search);
    const children = resolveSelector(row, spec.childrenField || 'children');
    const entry = {
      id,
      ...(policy.bindDraft && policy.draftRows && {row}),
      ...(policy.leafSelection && {
        group: resolveSelector(row, policy.leafSelection.exclusiveGroupField || '') || '',
        branch: resolveSelector(row, policy.leafSelection.exclusiveBranchField || '') || '',
        category: Array.isArray(children),
      }),
      include: Boolean(id && matches && canInclude && evaluatePlainVisibleWhen(policy.includeWhen, context, row)),
      exclude: Boolean(id && matches && spec.selectionMode === 'includeExclude' && canExclude &&
        evaluatePlainVisibleWhen(policy.excludeWhen, context, row)),
    };
    byId.set(id, entry);
    entry.children = !openedBranches || openedBranches.has(id) ? visit(children) : [];
    return entry;
  });
  return {roots: visit(nodes), byId, storeOppositeChildren: policy.inheritSelection && policy.storeOppositeChildren, independent: Boolean(spec.lazyChildren && !policy.inheritSelection && !policy.leafSelection)};
}

export function projectTreeDraftRows(view, {selected, excluded}, previous, projection) {
  const retained = new Map((Array.isArray(previous) ? previous : []).map(row => [row?.id, row]));
  return [...new Set([...selected, ...excluded])].flatMap(id => {
    const source = view.byId.get(id)?.row;
    if (!source) return retained.has(id) ? [retained.get(id)] : [];
    const values = Object.fromEntries(projection.map(selector =>
      [selector, snapshotResourceValue(resolveSelectorParts(source, selector.split('.'), true) ?? null)]));
    return [{id, values}];
  });
}

export function inheritedTreeSelection(view, selected, excluded) {
  const includedIds = new Set(selected);
  const excludedIds = new Set(excluded);
  const states = new Map();
  const visit = (node, inherited) => {
    const explicit = excludedIds.has(node.id) ? 'exclude' : includedIds.has(node.id) ? 'include' : null;
    const forced = inherited === 'include' && !node.include && node.exclude ? 'exclude'
      : inherited === 'exclude' && node.include && !node.exclude ? 'include' : null;
    const effective = forced || (inherited === 'exclude' ? inherited : explicit || inherited);
    const state = {
      effective,
      include: node.include && !inherited,
      exclude: node.exclude && !forced && inherited !== 'exclude',
      mixedInclude: false,
      mixedExclude: false,
    };
    states.set(node.id, state);
    for (const child of node.children) {
      const childState = visit(child, effective);
      state.mixedInclude ||= childState.mixedInclude || includedIds.has(child.id);
      state.mixedExclude ||= childState.mixedExclude || excludedIds.has(child.id);
    }
    return state;
  };
  view.roots.forEach(node => visit(node, null));
  return states;
}

export function updateTreeSelection(view, selected, excluded, action, inherited, disabled) {
  const include = new Set(selected);
  const exclude = new Set(excluded);
  const clear = id => {
    include.delete(id);
    exclude.delete(id);
  };
  const assign = (node, mode, checked) => {
    if (inherited && !inherited.states.get(node.id)?.[mode]) return;
    clear(node.id);
    if (checked) (mode === 'include' ? include : exclude).add(node.id);
    if (view.independent) return;
    const opposite = mode === 'include' ? 'exclude' : 'include';
    const visit = children => {
      for (const child of children) {
        clear(child.id);
        if ((!inherited || view.storeOppositeChildren || action.kind === 'selectShown') && checked && !child[mode] && child[opposite]) {
          (opposite === 'include' ? include : exclude).add(child.id);
        }
        visit(child.children);
      }
    };
    const descendants = action.kind === 'selectShown' || action.kind === 'setShown' ? node.children : (inherited?.view.byId.get(node.id) || node).children;
    visit(descendants);
  };

  if (action.kind === 'clearShown') {
    for (const id of view.byId.keys()) clear(id);
  } else if (action.kind === 'setShown') {
    for (const node of action.nodes) assign(node, action.mode, true);
  } else if (action.kind === 'selectShown') {
    const visit = nodes => {
      for (const node of nodes) {
        const selectable = !disabled?.has(node.id) && (node.include || node.exclude);
        if (selectable) assign(node, node.include ? 'include' : 'exclude', true);
        if (view.independent || !selectable) visit(node.children);
      }
    };
    visit(view.roots);
  } else {
    const node = view.byId.get(action.id);
    if (node?.[action.mode] && !disabled?.has(node.id)) {
      const current = inherited?.states.get(node.id);
      const hasMixedChildren = current?.mixedInclude || current?.mixedExclude;
    assign(node, action.mode, action.checked && (action.kind === 'setMode' || !hasMixedChildren));
    }
  }
  return {selected: [...include], excluded: [...exclude]};
}

export function canBulkEditTreeNode(node, mode, {disabled, inherited, leafPolicy, cycle}) {
  return node[mode] && !disabled?.has(node.id) &&
    (!inherited || cycle || inherited.states.get(node.id)?.[leafPolicy ? 'include' : mode]);
}

export function treeBulkCandidates(view, mode, options, visibleChildren) {
  const collect = nodes => nodes.flatMap(node => {
    if (!canBulkEditTreeNode(node, mode, options)) return collect(visibleChildren(node));
    if (options.leafPolicy && node.category) {
      return (options.inherited.states.get(node.id)?.leaves || [])
        .filter(leaf => canBulkEditTreeNode(leaf, mode, options));
    }
    return view.independent ? [node, ...collect(visibleChildren(node))] : [node];
  });
  const candidates = collect(view.roots);
  if (!options.leafPolicy || options.cycle) return candidates;
  // A bulk action cannot choose one of several mutually exclusive branches.
  const branches = new Map();
  for (const {group, branch} of candidates) {
    if (!group || !branch) continue;
    if (branches.has(group) && branches.get(group) !== branch) return [];
    branches.set(group, branch);
  }
  return candidates;
}

export async function completeTreeSelection(rows, view, spec, context, query, side, load, ancestors = new Set()) {
  const childField = spec.childrenField || 'children';
  const completed = await Promise.all(rows.map(async (row, index) => {
    const entry = view.roots[index];
    if (!entry.id || ancestors.has(entry.id)) return null;
    if (entry[side]) return row;
    const loaded = resolveSelector(row, childField);
    const children = Array.isArray(loaded) ? loaded
      : resolveSelector(row, spec.lazyChildren.hasChildrenField) === true ? await load(row) : [];
    if (children === null) return null;
    if (!children.length) return row;
    const nextAncestors = new Set(ancestors).add(entry.id);
    const childView = treeSelectionView(children, spec, context, query);
    const branch = await completeTreeSelection(children, childView, spec, context, query, side, load, nextAncestors);
    return branch === null ? null : setSelector(row, childField, branch);
  }));
  return completed.includes(null) ? null : completed;
}

export function setAllTreeSelection(view, selected, excluded, side, disabled, leavesOnly = false) {
  const ids = new Set(side === 'include' ? selected : excluded);
  const clearDescendants = node => {
    for (const child of node.children) {
      ids.delete(child.id);
      clearDescendants(child);
    }
  };
  const add = nodes => {
    for (const node of nodes) {
      if (node[side] && !disabled?.has(node.id) && (!leavesOnly || !node.category)) {
        ids.add(node.id);
        clearDescendants(node);
      } else {
        add(node.children);
      }
    }
  };
  add(view.roots);
  return side === 'include' ? {selected: [...ids], excluded: []} : {selected: [], excluded: [...ids]};
}

export function leafSelectionIndex(view, includeExclusions = false) {
  const entries = new Map();
  const collect = node => {
    const leaves = node.category
      ? node.children.flatMap(collect)
      : node.include || (includeExclusions && node.exclude) ? [node] : [];
    entries.set(node.id, {...node, leaves});
    return leaves;
  };
  view.roots.forEach(collect);
  return entries;
}

export function leafCycleStates(index, selected, excluded, disabled) {
  const targets = new Set(selected), exclusions = new Set(excluded);
  const states = new Map();
  for (const [id, node] of index) {
    const leaves = node.leaves.filter(leaf => !disabled?.has(leaf.id));
    const includedCount = leaves.filter(leaf => targets.has(leaf.id)).length;
    const excludedCount = leaves.filter(leaf => exclusions.has(leaf.id)).length;
    const effective = !node.category && disabled?.has(id)
      ? (exclusions.has(id) ? 'exclude' : targets.has(id) ? 'include' : null)
      : leaves.length && includedCount === leaves.length && !excludedCount ? 'include'
      : leaves.length && excludedCount === leaves.length && !includedCount ? 'exclude' : null;
    const canInclude = node.include && leaves.some(leaf => leaf.include);
    const canExclude = node.exclude && leaves.some(leaf => leaf.exclude);
    const partial = !effective && (includedCount > 0 || excludedCount > 0);
    const next = !effective && !partial ? (canInclude ? 'include' : 'exclude')
      : effective === 'include' && canExclude ? 'exclude' : null;
    states.set(id, {effective, include: canInclude || canExclude, mixedInclude: partial, leaves, next});
  }
  return states;
}

export function cycleLeafTreeSelection(state, selected, excluded) {
  if (!state?.include) return {selected, excluded};
  const targets = new Set(selected), exclusions = new Set(excluded);
  for (const leaf of state.leaves) {
    targets.delete(leaf.id);
    exclusions.delete(leaf.id);
    if (state.next === 'include' && leaf.include) targets.add(leaf.id);
    if (state.next === 'exclude' && leaf.exclude) exclusions.add(leaf.id);
  }
  return {selected: [...targets], excluded: [...exclusions]};
}

export function leafTreeSelection(index, selected, disabled) {
  const selectedIds = new Set(selected);
  const activeBranches = new Map();
  for (const id of selectedIds) {
    const node = index.get(id);
    if (!node?.group || !node.branch || node.category || !node.include) continue;
    const branches = activeBranches.get(node.group) || new Set();
    branches.add(node.branch);
    activeBranches.set(node.group, branches);
  }
  const states = new Map();
  for (const [id, node] of index) {
    const leaves = node.leaves.filter(leaf => {
      if (disabled?.has(leaf.id)) return false;
      const branches = activeBranches.get(leaf.group);
      return !branches?.size || (branches.size === 1 && branches.has(leaf.branch));
    });
    const selectedCount = node.leaves.filter(leaf => selectedIds.has(leaf.id) && !disabled?.has(leaf.id)).length;
    const fullySelected = selectedCount > 0 && selectedCount === leaves.length;
    // A malformed category spanning competing branches cannot pick a tier for the user.
    const groups = new Map();
    const compatible = leaves.every(leaf => {
      if (!leaf.group || !leaf.branch) return true;
      const branch = groups.get(leaf.group);
      groups.set(leaf.group, leaf.branch);
      return !branch || branch === leaf.branch;
    });
    states.set(id, {
      include: node.include && ((compatible && leaves.length > 0) || (!node.category && selectedIds.has(id))),
      effective: !node.category && selectedIds.has(id) ? 'include' : null,
      mixedInclude: node.category && selectedCount > 0,
      fullySelected,
      leaves,
    });
  }
  return states;
}

export function updateLeafTreeSelection(states, selected, action) {
  const state = states.get(action.id);
  if (!state?.include || action.mode !== 'include') return selected;
  const next = new Set(selected);
  const checked = action.checked && !state.fullySelected;
  if (!checked && state.effective === 'include') next.delete(action.id);
  for (const leaf of state.leaves) {
    if (checked) next.add(leaf.id);
    else next.delete(leaf.id);
  }
  return [...next];
}
