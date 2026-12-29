import React, { useEffect, useRef, useState } from 'react';
import { Callout, Spinner } from '@blueprintjs/core';
import Button from '../Button.jsx';
import { TextInput } from '../../packs/blueprint/index.jsx';
import SelectControl from '../SelectControl.jsx';
import ListPageDrawer, {
  ListPageDrawerBody,
  ListPageDrawerFooter,
  listPageDrawerSizes,
} from '../table/ListPageDrawer.jsx';
import { createReleaseMCPAdapter } from './releaseMCPAdapter.js';
import {
  applyMove,
  assignmentPlan,
  hasReleaseAudience,
  otherAssignments,
  releaseArtifactID,
  releaseName,
  releaseRootID,
} from './releaseAssignments.js';
import {
  currentPolicy,
  policyHeads,
  PolicyRules,
  priorityConflict,
  conflictsAtPriority,
} from './ReleasePolicies.jsx';
import './ReleaseManager.css';

// Only operations explicitly supplied by the host workbench may be used.
export function componentReleaseAPI(api, namespace) {
  if (!namespace || !api?.listReleasePolicies) return null;
  const methods = {
    'releases/list': api.listRevisionDestinations,
    'releases/candidates': api.getRevisionCandidate,
    'releases/publish': api.publishRevisionAssignment,
  };
  const native = typeof api.callReleaseTool === 'function';
  if (!native && !Object.values(methods).every((op) => typeof op === 'function')) return null;
  return createReleaseMCPAdapter({
    namespace,
    callTool: (method, input) => (native ? api.callReleaseTool(method, input) : methods[method](input)),
    listPolicies: () => api.listReleasePolicies(),
    createNamedPolicy: api.createNamedPolicy?.bind(api),
  });
}

const options = [
  ['author', 'Author only', 'The revision author sees this version first.'],
  ['draft', 'Draft', 'Share this revision with testers.'],
  ['release', 'Release', 'Choose Production or another named release.'],
];

function privatePolicy(head, author) {
  if (!author || !head?.policies || !head.policies.execute || !head.policies.describe) return false;
  return Object.values(head.policies).every(
    (p) =>
      p.mode === 'protected' &&
      p.rule?.kind === 'subject' &&
      p.rule.value === author &&
      !p.entityType &&
      !p.requiredScopes?.length
  );
}

const editable = (c) =>
  hasReleaseAudience(c) &&
  Array.isArray(c.bundle?.roots) &&
  ((c.activated === true && c.releaseStatus === 'active') ||
    (!c.public && c.releaseStatus === 'inactive' && c.activated === false && c.bundle?.inactive));
const exact = (c, root) => c.bundle?.roots?.some((r) => releaseRootID(r) === releaseRootID(root));
const ref = (p) => ({ resource: p.resource, revision: p.revision });

// The author is read back from the saved revision by the producer, not a
// display name, namespace owner or locally supplied identity. Each private
// channel reuses an ordinary single-subject named policy.
function existingPrivate(heads, channels, author) {
  return channels.find(
    (c) =>
      editable(c) &&
      !c.public &&
      c.policies.length === 1 &&
      privatePolicy(currentPolicy(heads, c.policies[0]), author) &&
      c.description === 'Author only'
  );
}
function privateDestination(heads, channels, author, namespace) {
  const prior = existingPrivate(heads, channels, author);
  if (prior) return prior;
  return {
    key: { namespace, name: 'author-' + globalThis.crypto.randomUUID(), scope: channels[0]?.key?.scope },
    description: 'Author only',
    revision: 0,
    policies: [],
  };
}

export async function revisionPlan({ api, candidate, channels, heads, target, namespace, personal, role }) {
  const { root, revisionAuthor } = candidate;
  if (!root?.hash || root.version < 1 || !root.uri || !root.kind)
    throw new Error('No exact revision was returned.');
  if (!target || target.key?.namespace !== namespace) throw new Error('Choose a release in this namespace.');
  const existing = channels.filter((c) => exact(c, root) && c.key.name !== target.key.name);
  if (existing.length > 1)
    throw new Error(
      'Multiple releases already contain this exact revision. Review their assignments in Releases.'
    );
  const prior = existing[0];
  if (prior && !editable(prior))
    throw new Error('The previous release cannot be changed here. Review it in Releases.');
  if (personal && !revisionAuthor) throw new Error('The server could not confirm the revision author.');
  if (
    personal &&
    target.revision &&
    (target.public || target.policies?.length !== 1 || !privatePolicy(currentPolicy(heads, target.policies[0]), revisionAuthor))
  )
    throw new Error('The author policy has changed. Reload before assigning this revision.');
  const selected = target.revision
    ? assignmentPlan([target], root, [target.key.name], { allowInactive: true })
    : [{ ...target, expectedRevision: 0, roots: [root] }];
  const removals = prior ? assignmentPlan([prior], root, [], { allowInactive: true }) : [];
  const others = otherAssignments(channels, namespace, target.key.name);
  // Only the selected family changes. Existing assignments of other families
  // remain intact even if the target contains thousands of resources.
  if (!target.revision) {
    if (!api.createNamedPolicy || (!personal && !role?.trim()))
      throw new Error('Choose a role to create the audience.');
    const rule = personal ? { kind: 'subject', value: revisionAuthor } : { kind: 'role', value: role.trim() };
    const priority = personal ? 400 : target.key.name === 'draft' ? 300 : 0;
    const use = { mode: 'protected', rule };
    const definition = {
      displayName: target.description + ' · ' + namespace + (personal ? ' · ' + revisionAuthor : ''),
      policies: { discover: use, describe: use, open: use, execute: { ...use, priority } },
    };

    for (const { channel, root: other } of others.get(releaseArtifactID(root)) || []) {
      if (
        releaseRootID(root) !== releaseRootID(other) &&
        ((channel.public && priority === 0) ||
          channel.policies?.some((r) => conflictsAtPriority(definition, currentPolicy(heads, r))))
      )
        throw new Error(
          'Priority ' +
            priority +
            ' conflicts with ' +
            channel.key.name +
            '. Set the release priority in Releases first.'
        );
    }
    const policy = await api.createNamedPolicy(globalThis.crypto.randomUUID(), definition);
    if (!policy?.resource?.id || !policy.revision || (personal && !privatePolicy(policy, revisionAuthor)))
      throw new Error('The audience policy was not confirmed. Reload before retrying.');
    selected[0].policies = [ref(policy)];
  } else {
    const collision = priorityConflict(
      [root],
      others,
      heads,
      selected[0]?.policies || target.policies,
      target.public === true
    );
    if (collision)
      throw new Error(
        'Priority ' +
          collision.rank +
          ' conflicts with ' +
          collision.channel +
          '. Review release priorities first.'
      );
  }
  return [...selected, ...removals];
}

export default function ReleaseRevision({
  api,
  namespace,
  title,
  uri,
  version,
  sourceRevision,
  onCreate,
  onClose,
  onApplied,
  onBusy,
  onStampOnly,
  defaultDraftRole = '',
}) {
  const [draftRole, setDraftRole] = useState(defaultDraftRole);
  const [productionRole, setProductionRole] = useState('');
  const [info, setInfo] = useState(null),
    [choice, setChoice] = useState('author'),
    [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [created, setCreated] = useState(null),
    [uncertain, setUncertain] = useState(false);
  const lock = useRef(false),
    alive = useRef(true);
  const fetchCandidate = async (ver, source) => {
    const candidate = await api.candidate(uri, Number(ver));
    if (source && Number(source) !== candidate.sourceRevision)
      throw new Error('The validated source changed. Reload the component before assigning a release.');
    return candidate;
  };
  useEffect(() => {
    alive.current = true;
    let current = true;
    Promise.all([api.list(), api.policies(), onCreate ? null : fetchCandidate(version, sourceRevision)])
      .then(([all, policies, candidate]) => {
        if (!current) return;
        const channels = all.filter((c) => c.key.namespace === namespace);
        setInfo({ channels, heads: policyHeads(policies), candidate });
      })
      .catch((cause) => {
        if (current) setError(cause.message || 'Release information is unavailable.');
      });
    return () => {
      current = false;
      alive.current = false;
    };
  }, [api, namespace, uri, version, sourceRevision]);
  const channels = info?.channels || [];
  const eligible = channels.filter(
    (c) =>
      editable(c) &&
      c.key.name &&
      (c.public || !c.policies.some((r) => !currentPolicy(info.heads, r))) &&
      c.description !== 'Author only'
  );
  const preset = (name, description) =>
    !api?.createNamedPolicy || channels.some((c) => c.key.name.toLowerCase() === name)
      ? null
      : {
          key: { namespace, name, scope: channels[0]?.key?.scope },
          revision: 0,
          policies: [],
          description,
        };
  const draft = eligible.find((c) => !c.public && c.key.name.toLowerCase() === 'draft') || preset('draft', 'Draft');
  const targets = eligible.filter((c) => c !== draft);
  const production = preset('production', 'Production');
  if (production) targets.push(production);
  const selected =
    choice === 'draft'
      ? draft
      : choice === 'release'
      ? targets.find((c) => c.key.name === destination)
      : null;

  const role = choice === 'draft' ? draftRole : productionRole;
  const action = onCreate && !created ? 'Create revision' : 'Assign revision';
  const author = info?.candidate?.revisionAuthor;
  const personalTarget = author && existingPrivate(info.heads, channels, author);
  const destinationChannel = choice === 'author' ? personalTarget : selected;
  const currentVersion = destinationChannel?.bundle?.roots.find((r) => r.uri === uri);
  const previous =
    info?.candidate && channels.filter((c) => exact(c, info.candidate.root) && c !== destinationChannel);
  const reason =
    choice === 'author'
      ? !onCreate && !author
        ? 'The author is unavailable. Check the saved revision.'
        : !personalTarget && !api?.createNamedPolicy
        ? 'Policy creation is unavailable.'
        : ''
      : !selected
      ? 'Choose an available release.'
      : previous?.length === 1 && previous[0].public && previous[0].bundle.roots.length === 1
      ? 'Moving this revision would leave a public release empty. Update that release first.'
      : !selected.revision && !role.trim()
      ? 'Enter a role for this new release.'
      : '';
  const close = () => {
    if (!lock.current) onClose(created);
  };
  const apply = async () => {
    if (!info || lock.current || reason || uncertain) return;
    lock.current = true;
    setBusy(true);
    setError('');
    onBusy?.(true);
    let saved = created,
      phase = 'lookup';
    try {
      let candidate = info.candidate;
      if (onCreate && !saved) {
        phase = 'create';
        saved = await onCreate();
        if (!saved?.version) throw new Error('No saved revision was returned.');
        if (alive.current) setCreated(saved);
      }
      if (saved) {
        phase = 'lookup';
        candidate = await fetchCandidate(saved.version, saved.sourceRevision);
      }
      if (!alive.current) return;
      const personal = choice === 'author';
      const target = personal
        ? privateDestination(info.heads, channels, candidate.revisionAuthor, namespace)
        : selected;
      phase = 'assignment';
      const plan = await revisionPlan({
        api,
        channels,
        heads: info.heads,
        candidate,
        target,
        namespace,
        personal,
        role,
      });
      await applyMove(api, plan, target.key.scope);
      if (alive.current)
        onApplied({
          version: candidate.root.version,
          audience: personal ? 'Author only' : target.key.name,
        });
    } catch (cause) {
      if (alive.current) {
        setUncertain(phase === 'assignment' || phase === 'create');
        setError(
          (saved
            ? 'Revision v' + saved.version + ' was created. '
            : phase === 'create'
            ? 'Creation has not been confirmed. Check history before retrying. '
            : '') + (cause.message || 'Could not confirm release assignment.')
        );
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
      onBusy?.(false);
    }
  };
  return (
    <ListPageDrawer
      isOpen
      title={onCreate ? 'Create revision' : 'Change audience'}
      size={listPageDrawerSizes.medium}
      isCloseButtonShown={!busy}
      canEscapeKeyClose={!busy}
      canOutsideClickClose={!busy}
      onClose={close}
    >
      <ListPageDrawerBody>
        <div className="forge-release-policy-edit">
          <strong>
            {title || uri}
            {version && !onCreate ? ' · v' + version : ''}
          </strong>
          {!info && !error && <Spinner size={18} />}
          {info && (
            <>
              <fieldset disabled={busy || uncertain}>
                <legend>Audience · Choose one</legend>
                {options.map(([value, label, hint]) => (
                  <label className="forge-revision-option" key={value}>
                    <input
                      type="radio"
                      name="revision-audience"
                      value={value}
                      checked={choice === value}
                      onChange={() => setChoice(value)}
                      disabled={(value === 'draft' && !draft) || (value === 'release' && !targets.length)}
                    />
                    <span>
                      <strong>{label}</strong>
                      <small>
                        {value === 'draft' && !draft
                          ? 'Configure a Draft release and tester policy in Releases first.'
                          : value === 'release' && !targets.length
                          ? 'Create a named release and audience first.'
                          : hint}
                      </small>
                    </span>
                  </label>
                ))}
              </fieldset>
              {choice === 'author' && (
                <div>
                  {author
                    ? 'Revision author · ' + author
                    : 'Uses the author recorded when the revision is saved.'}{' '}
                  {personalTarget ? (
                    <PolicyRules policy={currentPolicy(info.heads, personalTarget.policies[0])} />
                  ) : (
                    '· Priority 400 for new author policies.'
                  )}
                </div>
              )}
              {choice === 'release' && (
                <label>
                  Destination
                  <SelectControl
                    value={destination}
                    disabled={busy}
                    onChange={(e) => setDestination(e.target.value)}
                  >
                    <option value="">Choose a release</option>
                    {targets.map((c) => (
                      <option value={releaseName(c)} key={releaseName(c)}>
                        {c.revision ? releaseName(c) + (c.public ? ' · Public' : '') : 'New Production release'}
                      </option>
                    ))}
                  </SelectControl>
                </label>
              )}
              {selected && !selected.revision && (
                <label>
                  {choice === 'draft' ? 'Tester role' : 'Production role'}
                  <TextInput
                    aria-label={choice === 'draft' ? 'Tester role' : 'Production role'}
                    value={role}
                    disabled={busy}
                    onChange={choice === 'draft' ? setDraftRole : setProductionRole}
                    placeholder="Exact identity provider role"
                  />
                  <small>
                    Creates a named policy at priority {choice === 'draft' ? 300 : 0}. You can add roles in
                    Releases.
                  </small>
                </label>
              )}
              {selected && (
                <div>
                  <strong>{selected.key.name}</strong>
                  {selected.public && <p>Public · Priority 0. Anyone can read the published contents.</p>}
                  {selected.policies?.map((r) => (
                    <PolicyRules key={r.resource.id} policy={currentPolicy(info.heads, r)} />
                  ))}
                </div>
              )}
              {destinationChannel && (
                <p>
                  {currentVersion
                    ? info?.candidate && releaseRootID(currentVersion) === releaseRootID(info.candidate.root)
                      ? 'This revision is already assigned here.'
                      : 'Replaces v' + currentVersion.version + '. Previous revisions stay in history.'
                    : 'Adds this resource to the release.'}
                </p>
              )}
              {(destinationChannel || choice === 'author') && previous?.length === 1 && (
                <p>
                  v{info.candidate.root.version} will leave {releaseName(previous[0])}.{' '}
                  {previous[0].public && previous[0].bundle.roots.length === 1
                    ? 'A public release must retain at least one resource.'
                    : previous[0].bundle.roots.length === 1
                    ? 'That release will become inactive and keep its audience and priority.'
                    : 'Other resources in that release stay assigned.'}
                </p>
              )}
              {!onCreate && <p>Changing the audience keeps the exact same content and revision number.</p>}
              {reason && <p>{reason}</p>}
            </>
          )}
          {error && (
            <Callout intent="danger" role="alert">
              {error}
            </Callout>
          )}
        </div>
      </ListPageDrawerBody>
      <ListPageDrawerFooter
        actions={
          <>
            {onStampOnly && !created && !uncertain && (
              <Button disabled={busy} variant="secondary" onClick={onStampOnly}>
                Stamp without publishing
              </Button>
            )}
            <Button disabled={busy} onClick={close} variant="ghost">
              {created ? 'Close' : 'Cancel'}
            </Button>
            <Button
              variant="primary"
              onClick={apply}
              disabled={!info || busy || !!reason || uncertain}
              loading={busy}
            >
              {action}
            </Button>
          </>
        }
      />
    </ListPageDrawer>
  );
}
