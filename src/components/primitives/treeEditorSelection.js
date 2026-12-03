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

export function updateTreeSelection(view, selected, excluded, action) {
  const include = new Set(selected);
  const exclude = new Set(excluded);
  const clear = id => {
    include.delete(id);
    exclude.delete(id);
  };
  const assign = (node, mode, checked) => {
    clear(node.id);
    if (checked) (mode === 'include' ? include : exclude).add(node.id);
    const opposite = mode === 'include' ? 'exclude' : 'include';
    const visit = children => {
      for (const child of children) {
        clear(child.id);
        if (checked && !child[mode] && child[opposite]) {
          (opposite === 'include' ? include : exclude).add(child.id);
        }
        visit(child.children);
      }
    };
    visit(node.children);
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
    if (node?.[action.mode]) assign(node, action.mode, action.checked);
  }
  return {selected: [...include], excluded: [...exclude]};
}
