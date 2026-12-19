import StudioIcon from '../Icon.jsx';
import {isDataSourceLocalDenial} from '../dataSourceAuthorization.js';
import {dataSourceRequestId} from './bindingGeneration.js';
import {formatDataSourceError, isTransientReadError} from '../../utils/dataSourceError.js';
import {containerSizingStyle} from '../containerSizing.js';
import React from 'react';
import {Button, Callout, Icon, Spinner} from '@blueprintjs/core';
import EmptyState from '../EmptyState.jsx';
import {useSignals} from '@preact/signals-react/runtime';
import {dataBoundaryState} from './presentationModels.js';
import {evaluatePlainVisibleWhen, trackVisibleWhen} from '../visibleWhen.js';

export default function DataStateBoundary({sizingMode = 'fill', container, context, children}) {
  useSignals();
  const spec = container.dataStateBoundary;
  if (!spec) return <>{children}</>;
  const renderEmptyContent = spec.renderEmptyContent === true
    || (spec.renderEmptyContent !== false && !!container?.table);
  const dataSourceRefs = (spec.dataSourceRefs?.length ? spec.dataSourceRefs : [container.dataSourceRef]).filter(Boolean);
  const contexts = dataSourceRefs.map((ref) => context.Context?.(ref) || context);
  const states = contexts.map((entry) => entry?.signals?.control?.value || {});
  const collections = contexts.map((entry) => {
    const rows = entry?.signals?.collection?.value;
    if (Array.isArray(rows) && rows.length) return rows;
    const form = entry?.signals?.form?.value;
    if (form && typeof form === 'object' && Object.keys(form).length) return [form];
    const metrics = entry?.signals?.metrics?.value;
    if (metrics && typeof metrics === 'object' && Object.keys(metrics).length) return [metrics];
    return Array.isArray(rows) ? rows : [];
  });
  trackVisibleWhen(spec.ignoreIdleWhen, context);
  const ignoreIdle = !!spec.ignoreIdleWhen && evaluatePlainVisibleWhen(spec.ignoreIdleWhen, context);
  const state = dataBoundaryState(states, collections, spec.allowPartial, ignoreIdle);
  // Public presentation state enables hosts to measure data rendering separately
  // from window attachment, without exposing records or inspecting runtime stores.
  const observedState = {'data-forge-data-state': state.kind, 'data-forge-data-sources': dataSourceRefs.join(',')};
  // Tables own a complete initial-loading presentation (toolbar, headers and
  // skeleton rows). Keep that shell mounted so controls such as date presets
  // can initialize required datasource parameters instead of deadlocking
  // behind the outer loading boundary.
  const tableOwnsLoading = state.kind === 'loading' && !!container.table;
  const errorAction = spec.errorAction && typeof spec.errorAction === 'object' ? spec.errorAction : null;
  // Only ordinary failed fetches owned by this boundary can be replayed.
  // Never infer a retry from a writer, invocation receipt or an idle source.
  const retryable = (entry) => {
    const control = entry?.signals?.control?.peek();
    const input = entry?.signals?.input?.peek();
    return control?.failedRequestSignature && isTransientReadError(control.error)
      && !control.loading && !control.inactive && input && !input.fetch && !input.refresh
      && !input.reviewedRequest && !dataSourceRequestId(input);
  };
  const canRetry = errorAction || (state.kind === 'error' && spec.errorAction == null && contexts.some(retryable));
  const retryIcon = errorAction?.icon || 'refresh';
  const retryError = () => {
    // An explicit action may point at an upstream source outside this boundary.
    const ref = errorAction?.dataSourceRef;
    const targets = ref ? [context.Context?.(ref)] : [...new Set(contexts.filter(retryable))];
    if (!targets.length && errorAction) targets.push(contexts[0] || context);
    for (const target of targets) {
      if (target?.signals?.control?.peek()?.loading || target?.signals?.input?.peek()?.fetch) continue;
      target?.handlers?.dataSource?.fetchCollection?.({cache: {bypassCache: errorAction?.bypassCache !== false}});
    }
  };
  // Dataset denial belongs to the datasource notification, not the window shell.
  // Keep fields, tabs, filters and unrelated content mounted.
  if (state.kind === 'error' && state.errors.every(error => isDataSourceLocalDenial(error))) return <>{children}</>;
  if (state.kind === 'loading' && !tableOwnsLoading) return <div style={containerSizingStyle(container,sizingMode,{chrome:true})} data-forge-primitive="dataStateBoundary" {...observedState} aria-busy="true"><div className="forge-data-state" role="status"><Spinner size={24}/><span>{spec.loadingMessage || 'Loading…'}</span></div>{children}</div>;
  if (state.kind === 'error' && spec.suppressErrorWhen && evaluatePlainVisibleWhen(spec.suppressErrorWhen, context)) return <>{children}</>;
  if (state.kind === 'error') {
    const errorContent=<div className="forge-data-error" role="alert" data-forge-primitive="dataStateBoundary" {...observedState}>
    <Icon icon={<StudioIcon name={"error"} className="bp6-icon"/>} aria-hidden="true"/>
    <div><strong>Unable to load data</strong><div>{String(spec.errorMessage || '').trim() || formatDataSourceError(state.errors[0]) || 'Please retry. If the problem continues, check the connection.'}</div></div>
    {canRetry ? <Button minimal icon={typeof retryIcon === "string" ? <StudioIcon name={retryIcon} className="bp6-icon"/> : retryIcon} onClick={retryError} aria-label={errorAction?.label || 'Retry'} title={errorAction?.label || 'Retry'}/> : null}
    </div>;
    // Preserve filters, tabs and sibling loaders when one datasource fails.
    return <div style={containerSizingStyle(container,sizingMode,{chrome:true})} data-forge-primitive="dataStateBoundary" {...observedState}>{errorContent}{children}</div>;
  }
  if (state.kind === 'empty' && !renderEmptyContent) return <EmptyState icon="lucide:search" title={spec.emptyMessage || 'No data'}/>;
  if (state.kind === 'stale_empty' && !renderEmptyContent) return <div style={containerSizingStyle(container,sizingMode,{chrome:true})} data-forge-primitive="dataStateBoundary" {...observedState}><Callout intent="warning" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>{spec.staleMessage || 'Cached data may be stale.'}</Callout><EmptyState icon="lucide:search" title={spec.emptyMessage || 'No data'}/></div>;
  return <div style={containerSizingStyle(container,sizingMode,{chrome:true})} data-forge-primitive="dataStateBoundary" {...observedState} aria-busy={tableOwnsLoading || undefined}>{(state.kind === 'partial' || state.kind === 'stale' || state.kind === 'stale_empty') ? <Callout intent="warning" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>{(state.kind === 'stale' || state.kind === 'stale_empty') ? spec.staleMessage || 'Showing cached data.' : 'Some data is unavailable.'}</Callout> : null}{children}</div>;
}
