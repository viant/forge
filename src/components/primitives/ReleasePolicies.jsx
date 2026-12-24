import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Callout, Checkbox } from '@blueprintjs/core';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import CreatePolicy from './ReleasePolicyForm.jsx';
import './ReleasePolicies.css';
import ListPageDrawer, {
  ListPageDrawerBody,
  ListPageDrawerFooter,
  ListPageDrawerSearch,
  ListPageDrawerTitle,
} from '../table/ListPageDrawer.jsx';
import { releaseName } from './releaseAssignments.js';
import {
  action,
  currentPolicy,
  policyKey,
  policyLabel,
  priorityOf,
  ruleText,
  simpleRoles,
} from './releasePolicyModel.js';
export {
  conflictsAtPriority,
  currentPolicy,
  policyHeads,
  policyKey,
  policyLabel,
  priorityOf,
  rankedAudiences,
  priorityConflict,
  ruleText,
} from './releasePolicyModel.js';

export function PolicyRules({ policy, showPriority = true }) {
  if (!policy?.policies) return null;
  const execute = action(policy, 'execute');
  return (
    <span className="forge-release-rules">
      <span>
        {showPriority && 'Run · '}
        {ruleText(execute)}
        {showPriority && ' · Priority ' + (priorityOf(policy) ?? 'unavailable')}
      </span>
      {['describe', 'discover', 'open'].map((name) => {
        const value = action(policy, name);
        return value && ruleText(value) !== ruleText(execute) ? (
          <span key={name}>
            {name} · {ruleText(value)}
          </span>
        ) : null;
      })}
    </span>
  );
}
export function AudienceOrder({ rows }) {
  return (
    <div className="forge-release-order">
      <p>
        Highest priority first. Only releases containing the requested resource compete. Component and data
        restrictions still apply.
      </p>
      {rows.map(({ channel, policy, ref, priority }) => (
        <div key={JSON.stringify([channel.key, ref?.resource])} className="forge-release-order-row">
          <strong>{priority ?? '—'}</strong>
          <div>
            <strong>{releaseName(channel)}</strong> · {channel.releaseStatus || 'Status unavailable'}
            {channel.key.namespace && <small> · {channel.key.namespace}</small>}
            <div>{channel.public ? 'Public' : policy?.displayName || 'Policy details unavailable'}</div>
            <PolicyRules policy={policy} />
          </div>
        </div>
      ))}
      {!rows.length && <p>No releases with an assigned audience.</p>}
    </div>
  );
}

function PolicyRows({ list, heads, usage, picking, pending, onToggle, onCopy, disabled }) {
  return (
    <div className="forge-policy-rows">
      <div className="forge-policy-row forge-policy-head" aria-hidden="true">
        <span>Policy</span>
        <span>Required roles and rules</span>
        <span>Priority</span>
        <span />
      </div>
      {list.map((ref) => {
        const key = policyKey(ref),
          p = currentPolicy(heads, ref),
          label = policyLabel(p || ref);
        const shared = usage.get(key);
        const content = (
          <>
            <span>
              <strong>{label}</strong>
              {shared?.size > 0 && <small>Also used by {[...shared].join(', ')}</small>}
              {!p && <small>Unavailable for new releases</small>}
              {p && p.revision !== ref.revision && (
                <small>
                  Reviewed v{ref.revision} · Current v{p.revision}
                </small>
              )}
            </span>
            <span>
              {p?.policies ? (
                <PolicyRules policy={p} showPriority={false} />
              ) : (
                <small>Policy details unavailable</small>
              )}
            </span>
            <span className="forge-policy-rank">
              <span>Priority </span>
              {priorityOf(p) ?? '—'}
            </span>
          </>
        );
        if (picking)
          return (
            <div
              className="forge-policy-row forge-policy-choice"
              key={key}
              onClick={(e) => {
                if (!disabled && !e.target.closest('label,input')) onToggle(ref);
              }}
            >
              {content}
              <Checkbox
                aria-label={'Select ' + label}
                checked={pending.has(key)}
                onChange={() => onToggle(ref)}
                disabled={disabled}
              />
            </div>
          );
        return (
          <div className="forge-policy-row" key={key}>
            {content}
            <div className="forge-policy-actions">
              {onCopy && simpleRoles(p) && (
                <Button
                  variant="ghost"
                  size="compact"
                  disabled={disabled}
                  icon="lucide:copy"
                  hideLabel
                  title="Copy and replace for this release"
                  aria-label={'Copy ' + label + ' for this release'}
                  onClick={() => onCopy(p)}
                />
              )}
              <Button
                variant="ghost"
                size="compact"
                icon="lucide:x"
                hideLabel
                aria-label={'Remove ' + label}
                title="Remove from this release"
                disabled={disabled}
                onClick={() => onToggle(ref)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ReleasePolicies({
  api,
  rows,
  heads,
  name,
  namespace,
  selected,
  disabled,
  publicAudience,
  onPublicChange,
  onSelect,
  roots,
  candidates,
  others,
  conflicts,
}) {
  const [view, setView] = useState('');
  const [previous, setPrevious] = useState('');
  const [seed, setSeed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(new Map());
  const [limit, setLimit] = useState(25);
  const [undo, setUndo] = useState(null);
  const change = (next, created) => {
    setUndo(null);
    onSelect(next, created);
  };
  const chosen = useMemo(() => new Set(selected.map(policyKey)), [selected]);
  const usage = useMemo(() => {
    const result = new Map();
    for (const { ref, channel } of rows) {
      if (!ref || (releaseName(channel) === name && channel.key.namespace === namespace)) continue;
      const k = policyKey(ref);
      if (!result.has(k)) result.set(k, new Set());
      result
        .get(k)
        .add(
          (channel.key.namespace === namespace ? '' : channel.key.namespace + ' / ') + releaseName(channel)
        );
    }
    return result;
  }, [rows, namespace, name]);
  const inventory = useMemo(
    () =>
      Array.from(heads.values(), (p) => ({
        policy: p,
        key: policyKey(p),
        priority: priorityOf(p),
        search: [policyLabel(p), ...Object.values(p.policies || {}).map(ruleText)].join(' ').toLowerCase(),
      })).sort((a, b) => (b.priority ?? -Infinity) - (a.priority ?? -Infinity)),
    [heads]
  );
  const options = useMemo(() => inventory.filter((entry) => !chosen.has(entry.key)), [inventory, chosen]);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? options.filter((p) => p.search.includes(term)) : options;
  }, [options, query]);
  const canCreate = !!api.createNamedPolicy && !disabled && !publicAudience;
  const original = selected.length === 1 ? currentPolicy(heads, selected[0]) : null;
  const copied = simpleRoles(original) ? original : null;
  const ordered = useMemo(
    () =>
      [...selected].sort(
        (a, b) =>
          (priorityOf(currentPolicy(heads, b)) ?? -Infinity) -
          (priorityOf(currentPolicy(heads, a)) ?? -Infinity)
      ),
    [heads, selected]
  );
  const close = () => {
    setBusy(false);
    setView('');
    setPrevious('');
    setSeed(null);
  };
  const back = () => (previous ? setView(previous) : close());
  const create = (from = null) => {
    setPrevious(view);
    setSeed(from);
    setView('create');
  };
  const openPicker = () => {
    setQuery('');
    setPending(new Map());
    setLimit(25);
    setView('pick');
  };
  const toggle = (ref) =>
    setPending((old) => {
      const next = new Map(old);
      if (!next.delete(policyKey(ref))) next.set(policyKey(ref), ref);
      return next;
    });
  const staged = useMemo(() => [...selected, ...pending.values()], [selected, pending]);
  const overlap = useMemo(
    () => (view === 'pick' ? conflicts?.assignment(staged, false) : null),
    [view, conflicts, staged]
  );
  const title =
    view === 'create' ? 'Create policy' : view === 'pick' ? 'Add existing policies' : 'Release policies';
  const target = name.trim() || 'New release';
  const body = useRef(null);
  const focusView = () => {
    const el = body.current?.querySelector(
      '.forge-drawer-body input:not(:disabled), .forge-drawer-actions button:not(:disabled)'
    );
    el?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (view) focusView();
  }, [view]);
  return (
    <>
      <fieldset className="forge-release-audience" disabled={disabled}>
        <legend>Release audience</legend>
        <div className="forge-audience-bar">
          <SelectControl
            id="release-audience"
            aria-label="Audience"
            disabled={disabled}
            value={publicAudience ? 'public' : 'policies'}
            onChange={(e) => {
              setUndo(null);
              onPublicChange(e.target.value === 'public');
            }}
          >
            <option value="policies">Selected policies ({selected.length})</option>
            <option value="public">Public</option>
          </SelectControl>
          <div className="forge-policy-actions">
            <Button variant="ghost" onClick={() => setView('order')} disabled={disabled}>
              Release policies
            </Button>
            {!publicAudience && (
              <>
                <Button
                  variant="secondary"
                  icon="lucide:plus"
                  disabled={disabled || !options.length}
                  onClick={openPicker}
                >
                  Add existing
                </Button>
                {api.createNamedPolicy && (
                  <Button variant="primary" icon="lucide:plus" disabled={!canCreate} onClick={() => create()}>
                    Create policy
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        {publicAudience ? (
          <p>Anyone can read the published contents. Editing and publishing still require permission.</p>
        ) : (
          <>
            {selected.length > 0 ? (
              <>
                <p>Users can qualify through any selected policy. Each keeps its own priority.</p>
                <PolicyRows
                  list={ordered}
                  heads={heads}
                  usage={usage}
                  onCopy={canCreate ? create : null}
                  disabled={disabled}
                  onToggle={(ref) => {
                    setUndo({ ref, index: selected.indexOf(ref) });
                    onSelect(selected.filter((p) => p !== ref));
                  }}
                />
              </>
            ) : (
              !disabled && (
                <p>
                  {!options.length && !canCreate
                    ? 'No policies are available for this release. Create an account policy in Security, then reload.'
                    : canCreate
                    ? 'Add an existing policy or create one for this release.'
                    : 'Add an existing policy to define who can use this release.'}
                </p>
              )
            )}
            {undo && !chosen.has(policyKey(undo.ref)) && (
              <div role="status" className="forge-audience-note">
                Removed {policyLabel(currentPolicy(heads, undo.ref) || undo.ref)} from this release only.
                <Button
                  variant="ghost"
                  size="compact"
                  disabled={disabled}
                  onClick={() => {
                    const next = [...selected];
                    next.splice(undo.index, 0, undo.ref);
                    onSelect(next);
                    setUndo(null);
                  }}
                >
                  Undo
                </Button>
              </div>
            )}
          </>
        )}
      </fieldset>
      <ListPageDrawer
        isOpen={!!view}
        className="forge-audience-drawer"
        onOpened={() => {
          if (!body.current?.contains(document.activeElement)) focusView();
        }}
        onOpening={(el) => {
          body.current = el;
        }}
        title={
          <ListPageDrawerTitle
            title={title}
            onBack={view === 'create' && previous ? back : undefined}
            backDisabled={busy}
            backLabel="Back to release policies"
          />
        }
        accessibleTitle={title}
        size={view === 'create' ? 'min(1040px, 100vw)' : 'min(780px, 100vw)'}
        onClose={() => {
          if (!busy) close();
        }}
        isCloseButtonShown={!busy}
      >
        {view === 'create' ? (
          <CreatePolicy
            api={api}
            seed={seed}
            initialName={seed ? policyLabel(seed) + ' copy' : name.trim() ? name.trim() + ' viewers' : ''}
            name={target}
            namespace={namespace}
            heads={heads}
            selected={selected}
            roots={roots}
            candidates={candidates}
            others={others}
            conflicts={conflicts}
            disabled={!canCreate}
            busy={busy}
            setBusy={setBusy}
            close={close}
            onSelect={change}
            back={back}
          />
        ) : view === 'pick' ? (
          <>
            <ListPageDrawerBody>
              <div className="forge-policy-picker">
                <p>
                  Choose policies to add to <strong>{target}</strong>. Existing assignments stay unchanged.
                </p>
                <ListPageDrawerSearch
                  label="Search policies by name or role"
                  value={query}
                  onChange={(q) => {
                    setQuery(q);
                    setLimit(25);
                  }}
                />
                <small>
                  {matches.length} available · {pending.size} selected
                </small>
                {matches.length ? (
                  <PolicyRows
                    list={matches.slice(0, limit).map((m) => m.policy)}
                    picking
                    pending={pending}
                    heads={heads}
                    usage={usage}
                    onToggle={toggle}
                    disabled={disabled}
                  />
                ) : (
                  <p>No matching policies available.</p>
                )}
                {limit < matches.length && (
                  <Button variant="ghost" onClick={() => setLimit(limit + 25)}>
                    Show more policies
                  </Button>
                )}
                {overlap && (
                  <Callout intent="warning" role="alert">
                    Priority {overlap.rank} also selects a different revision in {overlap.channel}. Resolve
                    the conflict before publishing.
                  </Callout>
                )}
              </div>
            </ListPageDrawerBody>
            <ListPageDrawerFooter
              actions={
                <>
                  <Button variant="ghost" onClick={close}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!pending.size || disabled}
                    onClick={() => {
                      change(staged);
                      close();
                    }}
                  >
                    Add selected
                  </Button>
                </>
              }
            />
          </>
        ) : (
          <>
            <ListPageDrawerBody>
              <AudienceOrder rows={rows} />
            </ListPageDrawerBody>
            <ListPageDrawerFooter
              actions={
                <>
                  <Button variant="ghost" onClick={close}>
                    Close
                  </Button>
                  {canCreate && (
                    <Button variant="primary" onClick={() => create(copied)}>
                      Assign roles
                    </Button>
                  )}
                </>
              }
            />
          </>
        )}
      </ListPageDrawer>
    </>
  );
}
