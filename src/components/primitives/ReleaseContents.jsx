import React, { useMemo, useState } from 'react';
import { Checkbox } from '@blueprintjs/core';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import { TextInput } from '../../packs/blueprint/index.jsx';
import ListPageDrawer, {
  ListPageDrawerBody,
  ListPageDrawerFooter,
  listPageDrawerSizes,
} from '../table/ListPageDrawer.jsx';
import { releaseRootID, releaseArtifactID, releaseName, resourceChanges } from './releaseAssignments.js';

const title = (root) => root.title || root.displayName || root.name || root.uri.split('/').pop() || root.uri;
const size = 25;

function indexResources(candidates, included) {
  const byID = new Map();
  for (const root of [...candidates, ...included]) {
    const id = releaseArtifactID(root);
    if (!byID.has(id))
      byID.set(id, { id, title: title(root), kind: root.kind, uri: root.uri, revisions: new Map() });
    const revisions = byID.get(id).revisions;
    if (!revisions.has(releaseRootID(root))) revisions.set(releaseRootID(root), root);
  }
  for (const group of byID.values()) {
    group.choices = [...group.revisions.values()].sort((a, b) => b.version - a.version);
    group.search = [group.kind, group.uri, ...group.choices.map(title)].join(' ').toLocaleLowerCase();
  }
  return byID;
}

function ResourceRows({ groups, selected, pick, remove, adding, others, onMove, children }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const kinds = useMemo(() => [...new Set(groups.map((g) => g.kind))].sort(), [groups]);
  const filter = kinds.includes(kind) ? kind : '';
  const needle = query.trim().toLocaleLowerCase();
  const rows = groups.filter((g) => (!filter || filter === g.kind) && g.search.includes(needle));
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  const label = adding ? 'available' : 'included';
  return (
    <>
      <div className="forge-release-controls">
        <TextInput
          type="search"
          id={adding ? 'release-add-query' : 'release-artifact-query'}
          aria-label={'Search ' + label + ' resources'}
          value={query}
          onChange={(v) => {
            setPage(0);
            setQuery(v);
          }}
          placeholder="Search name, type or URI"
        />
        <SelectControl
          aria-label={'Filter ' + label + ' types'}
          value={filter}
          onChange={(e) => {
            setKind(e.target.value);
            setPage(0);
          }}
        >
          <option value="">All types</option>
          {kinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </SelectControl>
        {children}
      </div>
      {!adding && rows.length > 0 && (
        <div className="forge-release-columns" aria-hidden="true">
          <span>Resource</span>
          <span>Revision</span>
          <span>Other releases</span>
          <span>Actions</span>
        </div>
      )}
      <div className="forge-release-rows">
        {rows.slice(current * size, (current + 1) * size).map((group, index) => {
          const { id, kind, title, uri, revisions, choices } = group;
          const value = selected.get(id);
          const name = kind + ' · ' + title;
          const text = (
            <span className="forge-release-name" title={uri}>
              {title}
              <small>{kind}</small>
            </span>
          );
          return (
            <div key={id} className="forge-release-manager-artifact">
              {adding ? (
                <Checkbox
                  aria-label={'Select ' + name}
                  checked={!!value}
                  onChange={() => pick(id, value ? null : choices[0])}
                >
                  {text}
                </Checkbox>
              ) : (
                text
              )}
              <SelectControl
                id={adding ? 'release-add-' + index : 'release-artifact-' + index}
                aria-label={'Revision for ' + name}
                value={releaseRootID(value || choices[0])}
                onChange={(event) => pick(id, revisions.get(event.target.value))}
              >
                {choices.map((root) => (
                  <option key={releaseRootID(root)} value={releaseRootID(root)}>
                    Revision {root.version}
                    {root.description ? ' · ' + root.description : ''}
                  </option>
                ))}
              </SelectControl>
              {!adding && (
                <small className="forge-release-siblings">
                  {others?.get(id)?.map(({ channel, root }) => (
                    <span key={releaseName(channel)}>
                      {releaseName(channel)} · v{root.version}
                    </span>
                  )) || '—'}
                </small>
              )}
              {!adding && (
                <span className="forge-release-actions">
                  {onMove && (
                    <Button
                      variant="ghost"
                      size="compact"
                      onClick={() => onMove(value)}
                      aria-label={'Move ' + name}
                    >
                      Move
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="compact"
                    aria-label={'Remove ' + name}
                    title={'Remove ' + title}
                    onClick={() => remove(id)}
                  >
                    Remove
                  </Button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      {!rows.length && (
        <p>
          {groups.length
            ? 'No matching resources.'
            : adding
            ? 'All resources are included.'
            : 'No resources included. Choose Add resources to begin.'}
        </p>
      )}
      <div className="forge-release-controls">
        <span role="status">
          {rows.length} {label} · Page {current + 1} of {pages}
        </span>
        {pages > 1 && (
          <>
            <Button disabled={!current} onClick={() => setPage(current - 1)} variant="secondary">
              Previous
            </Button>
            <Button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)} variant="secondary">
              Next
            </Button>
          </>
        )}
      </div>
    </>
  );
}

export default function ReleaseContents({ candidates, roots, disabled, onChange, others, original, onMove }) {
  const changes = useMemo(() => resourceChanges(original, roots), [original, roots]);
  const [staged, setStaged] = useState(null);
  const [removed, setRemoved] = useState(null);
  const groups = useMemo(() => indexResources(candidates, roots), [candidates, roots]);
  const included = useMemo(() => new Map(roots.map((root) => [releaseArtifactID(root), root])), [roots]);
  const available = useMemo(
    () => [...groups.values()].filter((g) => !included.has(g.id)),
    [groups, included]
  );
  const visible = useMemo(() => [...included.keys()].map((id) => groups.get(id)), [groups, included]);
  const close = () => setStaged(null);
  const pick = (id, value) =>
    setStaged((prior) => {
      const next = new Map(prior);
      if (value) next.set(id, value);
      else next.delete(id);
      return next;
    });
  const apply = () => {
    if (disabled || !staged?.size) return;
    const additions = [...staged].filter(
      ([id, v]) => !included.has(id) && groups.get(id)?.revisions.has(releaseRootID(v))
    );
    onChange([...roots, ...additions.map(([, root]) => root)]);
    close();
  };
  return (
    <fieldset disabled={disabled} className="forge-release-contents">
      <legend>Included resources ({roots.length})</legend>
      <ResourceRows
        onMove={changes.length ? undefined : onMove}
        others={others}
        groups={visible}
        selected={included}
        pick={(id, value) => onChange(roots.map((root) => (releaseArtifactID(root) === id ? value : root)))}
        remove={(id) => {
          setRemoved(included.get(id));
          onChange(roots.filter((root) => releaseArtifactID(root) !== id));
        }}
      >
        <Button
          variant="secondary"
          icon="lucide:plus"
          disabled={!available.length}
          onClick={() => setStaged(new Map())}
        >
          Add resources
        </Button>
      </ResourceRows>
      {removed && !included.has(releaseArtifactID(removed)) && (
        <div className="forge-release-controls">
          <span>Removed {title(removed)}</span>
          <Button
            variant="ghost"
            onClick={() => {
              onChange([...roots, removed]);
              setRemoved(null);
            }}
          >
            Undo
          </Button>
        </div>
      )}
      {changes.length > 0 && (
        <details className="forge-release-diff">
          <summary>Review changes ({changes.length})</summary>
          {changes.map(({ id, before, after }) => (
            <div className="forge-release-controls" key={id}>
              <span>
                {title(after || before)} · {before ? 'v' + before.version : 'Added'} →{' '}
                {after ? 'v' + after.version : 'Removed'}
              </span>
              <Button
                variant="ghost"
                onClick={() => {
                  const next = new Map(included);
                  if (before) next.set(id, before);
                  else next.delete(id);
                  setRemoved(null);
                  onChange([...next.values()]);
                }}
              >
                Undo change
              </Button>
            </div>
          ))}
        </details>
      )}
      <ListPageDrawer
        title="Add resources"
        isOpen={!!staged && !disabled}
        onClose={close}
        size={listPageDrawerSizes.wide}
      >
        <ListPageDrawerBody>
          <p>Resources already included are hidden.</p>
          {staged && <ResourceRows groups={available} selected={staged} pick={pick} adding />}
        </ListPageDrawerBody>
        <ListPageDrawerFooter
          actions={
            <>
              <span>{staged?.size || 0} selected</span>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button disabled={disabled || !staged?.size} onClick={apply}>
                Add selected
              </Button>
            </>
          }
        />
      </ListPageDrawer>
    </fieldset>
  );
}
