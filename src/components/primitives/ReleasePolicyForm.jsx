import React, { useMemo, useState, useRef, useEffect, useId } from 'react';
import { Callout, Checkbox } from '@blueprintjs/core';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import Icon from '../Icon.jsx';
import { TextInput } from '../../packs/blueprint/index.jsx';
import { ListPageDrawerBody, ListPageDrawerFooter } from '../table/ListPageDrawer.jsx';
import { releaseName, releaseArtifactID, releaseRootID } from './releaseAssignments.js';
import {
  action,
  buildPolicy,
  currentPolicy,
  policyKey,
  policyLabel,
  priorityOf,
  roleNames,
  simpleRoles,
  simpleRule,
} from './releasePolicyModel.js';

// Preview only the visible role conditions. No subject, scope, group or
// exposure is inferred, and no simulated input is sent to the server.
function TestAccess({ name, roots, candidates, others, heads, selected, proposed, conflict }) {
  const [checked, setChecked] = useState(new Set());
  const [resource, setResource] = useState('');
  const [more, setMore] = useState(false);
  const [subject, setSubject] = useState('');
  const inventory = useMemo(() => {
    const titles = new Map(candidates.map((r) => [releaseRootID(r), r.title]));
    const byID = new Map();
    const options = (roots || []).map((r) => {
      const key = releaseArtifactID(r);
      byID.set(key, r);
      return (
        <option key={key} value={key}>
          {r.title || titles.get(releaseRootID(r)) || r.uri} · v{r.version}
        </option>
      );
    });
    return { byID, options };
  }, [roots, candidates]);
  const root = inventory.byID.get(resource) || roots?.[0];
  const resourceRows = useMemo(() => {
    if (!root) return [];
    const list = [];
    const add = (label, pin, p, open = false) => {
      const condition = simpleRoles(p);
      const rule = condition ? null : simpleRule(p);
      const principal = rule?.kind === 'subject' && rule.value !== '*' ? rule.value : null;
      list.push({
        name: label,
        root: pin,
        policy: p,
        open,
        condition,
        principal,
        priority: open ? 0 : priorityOf(p),
      });
    };
    add(name, root, proposed);
    for (const ref of selected) add(name, root, currentPolicy(heads, ref));
    for (const { channel, root: other } of others.get(releaseArtifactID(root)) || []) {
      if (channel.public) add(releaseName(channel), other, null, true);
      else
        for (const ref of channel.policies || []) add(releaseName(channel), other, currentPolicy(heads, ref));
    }
    return list.sort((a, b) => (b.priority ?? -Infinity) - (a.priority ?? -Infinity));
  }, [root, name, proposed, selected, others, heads]);
  const subjects = [...new Set(resourceRows.map((r) => r.principal).filter(Boolean))];
  const offer = simpleRoles(proposed)?.roles || [];
  const extra = [...new Set(resourceRows.flatMap((row) => row.condition?.roles || []))].filter(
    (r) => !offer.includes(r)
  );
  const testRoles = [...offer, ...extra.filter((r) => more || checked.has(r))];
  const rows = resourceRows.map((row) => {
    const rule = row.condition;
    const match = row.open
      ? true
      : row.principal
      ? row.principal === subject
      : !rule
      ? null
      : rule.all
      ? rule.roles.every((r) => checked.has(r))
      : rule.roles.some((r) => checked.has(r));
    return { ...row, match };
  });
  const winner = rows.find((r) => r.match);
  const unknown = rows.some(
    (r) => r.match === null && (!winner || r.priority == null || r.priority >= winner.priority)
  );
  const tie =
    winner &&
    rows.some(
      (r) => r.match && r.priority === winner.priority && releaseRootID(r.root) !== releaseRootID(winner.root)
    );
  const problem = !proposed
    ? 'Complete the role rule and priority.'
    : conflict || tie
    ? 'Resolve the priority conflict.'
    : unknown
    ? 'Some conditions require a verified user.'
    : '';
  const lower = [
    ...new Set(
      rows
        .filter((r) => r.match && r.priority < winner?.priority && r.name !== winner?.name)
        .map((r) => r.name)
    ),
  ];
  return (
    <aside className="forge-access-simulation" aria-label="Test access">
      <div className="forge-audience-bar">
        <h3>Test access</h3>
        <small>Simulation</small>
      </div>
      <p>Choose roles for an example user with namespace access.</p>
      {!root ? (
        <p className="forge-audience-note">
          {roots
            ? 'Add a resource to compare release priorities.'
            : 'Preview is unavailable until the staged resources are known.'}
        </p>
      ) : (
        <>
          <label className="forge-policy-field">
            Resource
            <SelectControl value={releaseArtifactID(root)} onChange={(e) => setResource(e.target.value)}>
              {inventory.options}
            </SelectControl>
          </label>
          {subjects.length > 0 && (
            <label className="forge-policy-field">
              Example user
              <SelectControl
                value={subjects.includes(subject) ? subject : ''}
                onChange={(e) => setSubject(e.target.value)}
              >
                <option value="">Other user</option>
                {subjects.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SelectControl>
            </label>
          )}
          <div className="forge-audience-checks">
            {testRoles.map((role) => (
              <Checkbox
                key={role}
                checked={checked.has(role)}
                onChange={() =>
                  setChecked((current) => {
                    const next = new Set(current);
                    if (!next.delete(role)) next.add(role);
                    return next;
                  })
                }
              >
                {role}
              </Checkbox>
            ))}
            {!!extra.length && (
              <Button variant="ghost" size="compact" aria-expanded={more} onClick={() => setMore(!more)}>
                {more ? 'Fewer test roles' : 'More test roles'}
              </Button>
            )}
          </div>
          <div role="status" className="forge-policy-result">
            <strong>
              {problem ||
                (winner ? 'Gets ' + winner.name + ' · v' + winner.root.version : 'No matching release')}
            </strong>
            {!problem && winner && (
              <p>
                {lower.length
                  ? lower.join(', ') +
                    ' also ' +
                    (lower.length === 1 ? 'matches' : 'match') +
                    '. ' +
                    winner.name +
                    ' has higher priority.'
                  : 'Highest matching priority for this resource.'}
              </p>
            )}
          </div>
          <div className="forge-rank-list">
            <div className="forge-rank-line">
              <span>Priority</span>
              <span>Release</span>
              <span>Result</span>
            </div>
            {rows.map((row, i) => (
              <div key={i} className="forge-rank-line" data-winner={!problem && row === winner}>
                <span>{row.priority ?? '—'}</span>
                <span>
                  {row.name} · v{row.root.version}
                  {row.policy?.displayName && <small>{row.policy.displayName}</small>}
                </span>
                <span>
                  {!problem && row === winner
                    ? 'Selected'
                    : row.match === null
                    ? 'Unknown'
                    : row.match
                    ? 'Matches'
                    : 'No match'}
                </span>
              </div>
            ))}
          </div>
          <small>
            This example assumes namespace and data access. Unknown conditions need a verified user. It does
            not change permissions.
          </small>
        </>
      )}
    </aside>
  );
}

export default function CreatePolicy({
  api,
  seed,
  initialName,
  name,
  namespace,
  heads,
  selected,
  roots,
  candidates,
  others,
  conflicts,
  disabled,
  busy,
  setBusy,
  close,
  onSelect,
  back,
}) {
  const original = simpleRoles(seed);
  const [roles, setRoles] = useState(original?.roles || []);
  const [all, setAll] = useState(original?.all || false);
  const [label, setLabel] = useState(initialName);
  const [priority, setPriority] = useState(
    String(priorityOf(seed) ?? (name.trim().toLowerCase() === 'draft' ? 300 : 0))
  );
  const [role, setRole] = useState('');
  const [error, setError] = useState('');
  const input = useRef(null);
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const suggestions = useMemo(
    () =>
      Array.from(
        new Set(Array.from(heads.values()).flatMap((p) => roleNames(action(p, 'execute')?.rule) || []))
      ).sort(),
    [heads]
  );
  const trimmed = role.trim();
  const add = () => {
    if (trimmed && !roles.includes(trimmed)) {
      setRoles([...roles, trimmed]);
      setRole('');
      input.current?.focus();
    }
  };
  const rank = Number(priority);
  const validRank = priority.trim() !== '' && Number.isSafeInteger(rank);
  const definition = useMemo(
    () => (validRank && roles.length ? buildPolicy(roles, all, rank) : null),
    [roles, all, rank, validRank]
  );
  const conflict = useMemo(() => definition && conflicts?.draft(definition), [definition, conflicts]);
  const kept = useMemo(
    () => (seed ? selected.filter((p) => policyKey(p) !== policyKey(seed)) : selected),
    [selected, seed]
  );
  const message = conflict
    ? 'Priority ' +
      conflict.rank +
      ' conflicts with ' +
      conflict.channel +
      ' for ' +
      conflict.resource +
      '. Choose another priority.'
    : !validRank
    ? 'Enter a whole number for priority.'
    : trimmed
    ? roles.includes(trimmed)
      ? 'This role is already selected.'
      : 'Add the role or clear the search field.'
    : '';
  const valid = label.trim() && definition && !message && !disabled;
  const save = async () => {
    if (!valid || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const policy = await api.createNamedPolicy(globalThis.crypto.randomUUID(), {
        ...definition,
        displayName: label.trim(),
      });
      if (!policy?.resource?.id || !(policy.revision > 0) || heads.has(policyKey(policy)))
        throw new Error('No new policy reference confirmed. Reload the policy list before retrying.');
      if (!alive.current) return;
      onSelect([...kept, policy], policy);
      close();
    } catch (cause) {
      if (alive.current)
        setError(cause.message || 'Could not confirm the policy save. Reload before retrying.');
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const listId = useId();
  return (
    <>
      <ListPageDrawerBody className="forge-policy-body">
        <div className="forge-policy-split">
          <div className="forge-policy-inputs">
            <div>
              <h3>
                {namespace} · {name}
              </h3>
              <p>
                {seed
                  ? 'Create a copy to replace “' +
                    policyLabel(seed) +
                    '” here. Other assignments stay unchanged.'
                  : 'Choose who can discover, open and run this release.'}
              </p>
              {!!kept.length && (
                <p>
                  Users can also qualify through{' '}
                  {kept.map((p) => policyLabel(currentPolicy(heads, p) || p)).join(', ')}.
                </p>
              )}
            </div>
            <label className="forge-policy-field">
              Policy name
              <TextInput
                fill
                required
                placeholder="Enter a policy name"
                disabled={busy}
                value={label}
                onChange={setLabel}
              />
            </label>
            <div className="forge-policy-block">
              <div className="forge-audience-bar">
                <h3>Required roles</h3>
                <div role="group" aria-label="Role matching" className="forge-policy-match">
                  {[false, true].map((value) => (
                    <Button
                      key={String(value)}
                      size="compact"
                      variant={value === all ? 'secondary' : 'ghost'}
                      aria-pressed={value === all}
                      disabled={busy}
                      onClick={() => setAll(value)}
                    >
                      {value ? 'All roles (AND)' : 'Any role (OR)'}
                    </Button>
                  ))}
                </div>
              </div>
              <p>{all ? 'Users need every selected role.' : 'Users need at least one selected role.'}</p>
              {roles.map((r) => (
                <div className="forge-role-line" key={r}>
                  <Icon name="lucide:users-round" />
                  <strong>{r}</strong>
                  <Button
                    size="compact"
                    variant="ghost"
                    icon="lucide:x"
                    hideLabel
                    aria-label={'Remove role ' + r}
                    disabled={busy}
                    onClick={() => setRoles(roles.filter((item) => item !== r))}
                  />
                </div>
              ))}
              <div className="forge-role-search">
                <TextInput
                  inputRef={input}
                  fill
                  leftIcon="lucide:search"
                  aria-label="Role name"
                  list={listId}
                  value={role}
                  disabled={busy}
                  placeholder="Search or enter an exact role"
                  onChange={setRole}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      add();
                    }
                  }}
                />
                <Button
                  variant="secondary"
                  disabled={busy || !trimmed || roles.includes(trimmed)}
                  onClick={add}
                >
                  Add role
                </Button>
              </div>
              <datalist id={listId}>
                {suggestions
                  .filter((r) => !roles.includes(r))
                  .map((r) => (
                    <option key={r} value={r} />
                  ))}
              </datalist>
              {roles.includes('*') && (
                <Callout intent="warning">
                  The wildcard matches any role. Review this broad audience before saving.
                </Callout>
              )}
            </div>
            <div className="forge-policy-block forge-policy-priority">
              <label className="forge-policy-field">
                Priority
                <TextInput type="number" disabled={busy} value={priority} onChange={setPriority} />
              </label>
              <p>The highest matching priority wins for each resource.</p>
            </div>
            <div className="forge-audience-note">
              <Icon name="lucide:info" />
              <small>
                Namespace access, resource restrictions and data filters still apply. This policy grants no
                editing rights.
              </small>
            </div>
            {message && (
              <Callout role="alert" intent={trimmed ? 'primary' : 'warning'}>
                {message}
              </Callout>
            )}
            {error && (
              <Callout intent="danger" role="alert">
                {error}
              </Callout>
            )}
          </div>
          <TestAccess
            name={name}
            roots={roots}
            candidates={candidates}
            others={others}
            heads={heads}
            selected={kept}
            proposed={definition}
            conflict={conflict}
          />
        </div>
      </ListPageDrawerBody>
      <ListPageDrawerFooter
        actions={
          <>
            <span className="forge-policy-hint">Access changes after publication.</span>
            <Button variant="ghost" disabled={busy} onClick={back}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={busy || !valid} onClick={save}>
              Create and select policy
            </Button>
          </>
        }
      />
    </>
  );
}
