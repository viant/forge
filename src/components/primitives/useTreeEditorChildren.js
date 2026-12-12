import React from 'react';
import {findMetadataSignal} from '../../core/store/signals.js';
import {resolveParameters} from '../../hooks/parameters.js';
import {formatDataSourceError} from '../../utils/dataSourceError.js';
import {resolveSelector, setSelector} from '../../utils/selector.js';
import {hasResolvedDependencies} from '../dataSourceDependencies.js';
import {extractData, isDeferredCacheHitEnvelope} from '../dataSourceExtract.js';
import {mutationCommandTargetParameters} from './editableCollectionModel.js';

export function useTreeEditorChildren(spec, context, rootContext, roots, query) {
  const binding = spec.lazyChildren;
  const ref = binding?.dataSourceRef;
  const metadataSignal = binding && findMetadataSignal(context.identity?.windowId);
  const metadata = binding && (metadataSignal?.value || context.metadata);
  const schema = metadata?.dataSource?.[ref];
  const reader = schema && context.Context?.(ref)?.handlers?.dataSource;
  const readParameters = () => binding?.parameters?.length
    ? mutationCommandTargetParameters(resolveParameters(binding.parameters, context), ref)
    : {};
  // The shared resolver peeks its source stores. Observe the window scope and the
  // roots' request inputs here, and recheck resolved bindings before publishing.
  if (binding) void context.signals?.windowForm?.value;
  const rootInput = binding && rootContext.signals?.input?.value;
  const rootRequestScope = binding && JSON.stringify([rootInput?.parameters, rootInput?.filter]);
  const parameters = readParameters();
  const signature = binding ? JSON.stringify(parameters) : '';
  const [, publish] = React.useReducer(value => value + 1, 0);
  const scope = React.useMemo(() => ({branches: new Map(), abort: new AbortController(), loadedCount: 0}),
    [roots, query, signature, binding, reader, metadata, rootRequestScope]);
  React.useLayoutEffect(() => {
    if (scope.abort.signal.aborted) scope.abort = new AbortController();
    return () => {
      scope.abort.abort();
      scope.branches.clear();
      scope.loadedCount = 0;
    };
  }, [scope]);

  const identity = spec.identityField || 'id';
  const childPath = spec.childrenField || 'children';
  const loadedCount = scope.loadedCount;
  const nodes = React.useMemo(() => {
    if (!binding || !loadedCount) return roots;
    const visit = (rows, ancestors = new Set()) => rows.flatMap(node => {
      const id = String(resolveSelector(node, identity) ?? '');
      if (ancestors.has(id)) return [];
      const children = scope.branches.get(id)?.rows || resolveSelector(node, childPath);
      return Array.isArray(children)
        ? setSelector(node, childPath, visit(children, new Set([...ancestors, id])))
        : node;
    });
    return visit(roots);
  }, [binding, scope, roots, identity, childPath, loadedCount]);

  const isCurrent = () => {
    if (scope.abort.signal.aborted || (metadataSignal?.peek() || context.metadata) !== metadata) return false;
    const input = rootContext.signals?.input?.peek?.() ?? rootInput;
    return JSON.stringify([input?.parameters, input?.filter]) === rootRequestScope &&
      JSON.stringify(readParameters()) === signature;
  };

  const load = async node => {
    if (!binding || resolveSelector(node, binding.hasChildrenField) !== true) return;
    const parent = resolveSelector(node, identity);
    const id = String(parent ?? '');
    const previous = scope.branches.get(id);
    if (!id || !isCurrent()) return null;
    if (previous?.rows) return previous.rows;
    if (previous?.pending) return previous.pending;
    const signal = scope.abort.signal;
    const pending = Promise.resolve().then(async () => {
      if (!isCurrent()) return null;
      try {
        if (!schema || !binding.parentParameter || typeof reader?.fetchRecords !== 'function') {
          throw new Error('Tree children datasource is unavailable.');
        }
        const required = binding.parameters?.filter(parameter => parameter.required === true);
        if (!hasResolvedDependencies(required, {...parameters})) throw new Error('Tree children scope is unavailable.');
        const input = setSelector(parameters, binding.parentParameter, parent);
        const response = await reader.fetchRecords({parameters: input, signal, cache: {bypassCache: true}, pageSize: null});
        if (!isCurrent()) return null;
        const records = isDeferredCacheHitEnvelope(response) ? null : extractData(schema.selectors, undefined, response, true).records;
        if (!Array.isArray(records) || records.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
          throw new Error('The tree children datasource did not return records.');
        }
        scope.branches.set(id, {rows: records});
        scope.loadedCount++;
        publish();
        return records;
      } catch (error) {
        if (isCurrent()) {
          scope.branches.set(id, {error: formatDataSourceError(error) || 'Could not load children.'});
          publish();
        }
        return null;
      }
    });
    scope.branches.set(id, {loading: true, pending});
    publish();
    return pending;
  };

  return {nodes, load, isCurrent, scope, branches: scope.branches};
}
