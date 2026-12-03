import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {resolveSelector} from '../../utils/selector.js';

function isRowPredicate(condition) {
  if (!condition || condition.dataSourceRef) return false;
  const children = [...(condition.all ?? []), ...(condition.any ?? []), ...(condition.not ? [condition.not] : [])];
  return children.length ? children.every(isRowPredicate) : condition.source?.toLowerCase() === 'row';
}

export function treeSelectionView(nodes, spec, context, query) {
  const byId = new Map();
  const policy = spec.selectionPolicy;
  const search = query.trim().toLowerCase();
  const canInclude = isRowPredicate(policy.includeWhen);
  const canExclude = isRowPredicate(policy.excludeWhen);
  const visit = rows => (rows || []).map(row => {
    const id = String(resolveSelector(row, spec.identityField || 'id') ?? '');
    const matches = !search || String(resolveSelector(row, spec.labelField || 'name') ?? '').toLowerCase().includes(search);
    const entry = {
      id,
      include: Boolean(id && matches && canInclude && evaluatePlainVisibleWhen(policy.includeWhen, context, row)),
      exclude: Boolean(id && matches && spec.selectionMode === 'includeExclude' && canExclude &&
        evaluatePlainVisibleWhen(policy.excludeWhen, context, row)),
    };
    byId.set(id, entry);
    entry.children = visit(resolveSelector(row, spec.childrenField || 'children'));
    return entry;
  });
  return {roots: visit(nodes), byId};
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

export function updateTreeSelection(view, selected, excluded, action, inherited) {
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
    const opposite = mode === 'include' ? 'exclude' : 'include';
    const visit = children => {
      for (const child of children) {
        clear(child.id);
        if (!inherited && checked && !child[mode] && child[opposite]) {
          (opposite === 'include' ? include : exclude).add(child.id);
        }
        visit(child.children);
      }
    };
    visit((inherited?.view.byId.get(node.id) || node).children);
  };

  if (action.kind === 'clearShown') {
    for (const id of view.byId.keys()) clear(id);
  } else if (action.kind === 'selectShown') {
    const visit = nodes => {
      for (const node of nodes) {
        if (node.include || node.exclude) assign(node, node.include ? 'include' : 'exclude', true);
        else visit(node.children);
      }
    };
    visit(view.roots);
  } else {
    const node = view.byId.get(action.id);
    if (node?.[action.mode]) {
      const current = inherited?.states.get(node.id);
      assign(node, action.mode, action.checked && !current?.mixedInclude && !current?.mixedExclude);
    }
  }
  return {selected: [...include], excluded: [...exclude]};
}
