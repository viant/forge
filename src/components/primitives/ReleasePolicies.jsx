import React, { useMemo, useState, useRef } from 'react';
import { Callout } from '@blueprintjs/core';
import Button from '../Button.jsx';
import { TextInput } from '../../packs/blueprint/index.jsx';
import ListPageDrawer, {
  ListPageDrawerBody,
  ListPageDrawerFooter,
  listPageDrawerSizes,
} from '../table/ListPageDrawer.jsx';
import { describePolicy } from './resourcePolicyReview.js';
import { releaseName, releaseArtifactID, releaseRootID } from './releaseAssignments.js';

// A channel stores a reviewed reference. The producer projects the current
// named head, which may be newer. Never infer policy membership from a label.
export function policyKey({ resource: r }) {
  return JSON.stringify([r?.tenant, r?.kind, r?.id, r?.version]);
}
export function policyHeads(policies) {
  return new Map(policies.map((p) => [policyKey(p), p]));
}
export function currentPolicy(heads, reference) {
  const head = heads.get(policyKey(reference));
  return head?.revision >= reference.revision ? head : undefined;
}
const action = (p, name) => p?.policies?.[name] ?? p?.policies?.['*'];
export const priorityOf = (p) => (action(p, 'execute') ? action(p, 'execute').priority ?? 0 : undefined);
function roleNames(rule) {
  if (rule?.kind === 'role' && rule.value) return [rule.value];
  if (rule?.kind === 'any' && rule.rules?.length && rule.rules.every((r) => r.kind === 'role' && r.value))
    return rule.rules.map((r) => r.value);
  return null;
}
export function ruleText(p) {
  if (!p) return 'Unavailable';
  const roles = p.mode === 'protected' && roleNames(p.rule);
  const text = roles
    ? roles.join(' OR ') + (p.entityType ? ' · ' + p.entityType + ' scope' : '')
    : describePolicy(p);
  return text + (p.requiredScopes?.length ? ' · Required scopes ' + p.requiredScopes.join(', ') : '');
}
export function PolicyRules({ policy }) {
  if (!policy?.policies) return null;
  const execute = action(policy, 'execute');
  return (
    <span className="forge-release-rules">
      <span>
        Run · {ruleText(execute)} · Priority {priorityOf(policy) ?? 'unavailable'}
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
export function rankedAudiences(channels, heads) {
  return channels
    .flatMap((channel) =>
      channel.public
        ? [{ channel, priority: 0 }]
        : (channel.policies || []).map((ref) => {
            const policy = currentPolicy(heads, ref);
            return { channel, policy, ref, priority: priorityOf(policy) };
          })
    )
    .sort((a, b) => (b.priority ?? -Infinity) - (a.priority ?? -Infinity));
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

// The shortcut creates a standalone named audience. Never rewrite shared
// roles, nested rules, scope restrictions, or audience assignments in place.
function simpleRoles(policy) {
  if (!policy?.policies) return null;
  const roles = roleNames(action(policy, 'execute')?.rule);
  if (!roles) return null;
  for (const [key, p] of Object.entries(policy.policies)) {
    if (
      !['*', 'discover', 'describe', 'execute', 'open'].includes(key) ||
      p.mode !== 'protected' ||
      Object.keys(p).some((k) => !['mode', 'priority', 'rule'].includes(k)) ||
      JSON.stringify(roleNames(p.rule)) !== JSON.stringify(roles)
    )
      return null;
  }
  return roles;
}

export function ReleasePolicies({ api, rows, heads, name, disabled, selected, onSelect }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [roles, setRoles] = useState([]);
  const [role, setRole] = useState('');
  const [priority, setPriority] = useState('0');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const suggestions = useMemo(
    () =>
      Array.from(
        new Set(Array.from(heads.values()).flatMap((p) => roleNames(action(p, 'execute')?.rule) || []))
      ).sort(),
    [heads]
  );
  const original = selected.length === 1 ? currentPolicy(heads, selected[0]) : null;
  const currentRoles = simpleRoles(original);
  const canCreate = api.createNamedPolicy && !disabled && (!selected.length || !!currentRoles);
  const start = () => {
    setRoles(currentRoles || []);
    setRole('');
    setError('');
    setLabel([name.trim(), 'viewers'].filter(Boolean).join(' '));
    setPriority(String(priorityOf(original) ?? 0));
    setEditing(true);
  };
  const trimmed = role.trim();
  const add = () => {
    if (trimmed && !roles.includes(trimmed)) {
      setRoles([...roles, trimmed]);
      setRole('');
    }
  };
  const close = () => {
    if (!locked.current) {
      setOpen(false);
      setEditing(false);
    }
  };
  const valid =
    label.trim() && roles.length && priority.trim() && Number.isSafeInteger(Number(priority)) && !trimmed;
  const save = async () => {
    if (locked.current || !valid || !canCreate) return;
    locked.current = true;
    setBusy(true);
    setError('');
    const rules = roles.map((value) => ({ kind: 'role', value }));
    const audience = { mode: 'protected', rule: rules.length === 1 ? rules[0] : { kind: 'any', rules } };
    try {
      const definition = {
        displayName: label.trim(),
        policies: {
          discover: audience,
          describe: audience,
          execute: { ...audience, priority: Number(priority) },
          open: audience,
        },
      };
      const policy = await api.createNamedPolicy(globalThis.crypto.randomUUID(), definition);
      if (!policy?.resource?.id || !(policy.revision > 0))
        throw new Error('No saved policy reference returned. Reload before retrying.');
      onSelect(policy);
      setOpen(false);
      setEditing(false);
    } catch (cause) {
      setError(cause.message || 'Could not confirm the policy save. Reload to check before retrying.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>
        Release policies
      </Button>
      <ListPageDrawer
        isOpen={open}
        title={editing ? 'Assign roles' : 'Release policies'}
        onClose={close}
        isCloseButtonShown={!busy}
        size={listPageDrawerSizes.wide}
      >
        <ListPageDrawerBody>
          {!editing ? (
            <>
              <AudienceOrder rows={rows} />
              {api.createNamedPolicy && !canCreate && (
                <p>
                  Use Security to edit complex or shared rules. To create a separate audience, clear the
                  selected policies first.
                </p>
              )}
            </>
          ) : (
            <div className="forge-release-policy-edit">
              <p>
                Create a separate policy for {name || 'this release'}. Existing policies and their other
                assignments stay unchanged. Publish the release to apply this selection.
              </p>
              <label>
                Policy name
                <TextInput value={label} disabled={busy} onChange={setLabel} />
              </label>
              <label>
                Priority
                <TextInput type="number" value={priority} disabled={busy} onChange={setPriority} />
              </label>
              <p>
                Higher numbers win. For example, use 300 for Draft, 200 and 100 for test variants, and 0 for
                Production.
              </p>
              <strong>Any of these roles</strong>
              <div className="forge-release-controls">
                {roles.map((value) => (
                  <Button
                    key={value}
                    size="compact"
                    variant="secondary"
                    aria-label={'Remove role ' + value}
                    disabled={busy}
                    onClick={() => setRoles(roles.filter((item) => item !== value))}
                  >
                    {value} ×
                  </Button>
                ))}
              </div>
              <div className="forge-release-controls">
                <TextInput
                  aria-label="Role name"
                  list="forge-release-known-roles"
                  value={role}
                  placeholder="Exact identity provider role"
                  onChange={setRole}
                  disabled={busy}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      add();
                    }
                  }}
                />
                <Button
                  variant="secondary"
                  onClick={add}
                  disabled={busy || !trimmed || roles.includes(trimmed)}
                >
                  Add role
                </Button>
              </div>
              <datalist id="forge-release-known-roles">
                {suggestions
                  .filter((r) => !roles.includes(r))
                  .map((r) => (
                    <option key={r} value={r} />
                  ))}
              </datalist>
              {roles.length > 0 && <p>Discover, describe, open and run · {roles.join(' OR ')}</p>}
              {error && (
                <Callout role="alert" intent="danger">
                  {error}
                </Callout>
              )}
            </div>
          )}
        </ListPageDrawerBody>
        <ListPageDrawerFooter
          actions={
            <>
              <Button variant="ghost" disabled={busy} onClick={editing ? () => setEditing(false) : close}>
                {editing ? 'Back' : 'Close'}
              </Button>
              {editing ? (
                <Button
                  variant="primary"
                  loading={busy}
                  disabled={busy || !valid || !canCreate}
                  onClick={save}
                >
                  Create and select policy
                </Button>
              ) : (
                canCreate && (
                  <Button variant="primary" onClick={start}>
                    Assign roles
                  </Button>
                )
              )}
            </>
          }
        />
      </ListPageDrawer>
    </>
  );
}

// Review only. Never make access decisions here. Distinct role names may
// overlap on the same identity; flag that case even when the groups differ.
// Distinct single-subject rules cannot overlap. Do not extend that
// inference to role names, group membership or compound policy conditions.
export function conflictsAtPriority(left, right) {
  const rank = priorityOf(left);
  if (!Number.isSafeInteger(rank) || rank !== priorityOf(right)) return false;
  const a = action(left, 'execute').rule,
    b = action(right, 'execute').rule;
  return !(a?.kind === 'subject' && b?.kind === 'subject' && a.value && b.value && a.value !== b.value);
}

export function priorityConflict(roots, others, heads, policies, isPublic) {
  const declarations = (refs, open) =>
    open
      ? [{ policies: { execute: { priority: 0 } } }]
      : refs?.map((ref) => currentPolicy(heads, ref)).filter(Boolean) || [];
  const chosen = declarations(policies, isPublic);
  if (!chosen.length) return null;
  const byChannel = new Map();
  for (const root of roots) {
    for (const { channel, root: existing } of others.get(releaseArtifactID(root)) || []) {
      if (releaseRootID(root) === releaseRootID(existing)) continue;
      if (!byChannel.has(channel)) byChannel.set(channel, declarations(channel.policies, channel.public));
      const collision = byChannel
        .get(channel)
        .find((policy) => chosen.some((item) => conflictsAtPriority(item, policy)));
      if (collision)
        return {
          rank: priorityOf(collision),
          channel: releaseName(channel),
          resource: root.title || root.uri,
        };
    }
  }
  return null;
}
