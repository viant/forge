// Exact root identity includes its immutable revision and hash. A family groups
// revisions only for the producer-supplied artifact, never for a component alias.
export const releaseRootID = (root) => JSON.stringify([root.kind, root.uri, root.version, root.hash]);
export const releaseArtifactID = (root) => JSON.stringify([root.kind, root.uri]);
export const releaseName = (channel) => channel.key?.name || '';

// Public is an explicit audience. A missing policy list alone never grants it.
export function hasReleaseAudience(channel) {
  if (channel.public === true)
    return channel.policies == null || (Array.isArray(channel.policies) && channel.policies.length === 0);
  return !channel.public && Array.isArray(channel.policies) && channel.policies.length > 0;
}

export function assignmentPlan(channels, root, selectedNames, { allowInactive = false } = {}) {
  if (!root?.uri || !root.kind || !root.version || !root.hash)
    throw new Error('An exact published artifact revision is required.');
  const desired = new Set(selectedNames),
    known = new Set(channels.map(releaseName));
  for (const name of desired)
    if (!known.has(name)) throw new Error('A selected release no longer exists. Reload before applying.');
  const changes = [];
  for (const channel of channels) {
    const name = releaseName(channel);
    if (!Array.isArray(channel.bundle?.roots))
      throw new Error(`Included artifacts for ${name} are unavailable. Reload before applying.`);
    const prior = channel.bundle.roots.filter((item) => releaseArtifactID(item) === releaseArtifactID(root));
    const wants = desired.has(name);
    const exact = prior.some((item) => releaseRootID(item) === releaseRootID(root));
    // Other revisions are not membership in the selected exact root. They
    // change only when the user explicitly selects this channel to replace it.
    if ((wants && exact) || (!wants && !exact)) continue;
    const reactivating =
      allowInactive &&
      !channel.public &&
      wants &&
      channel.releaseStatus === 'inactive' &&
      channel.activated === false &&
      channel.bundle.inactive &&
      channel.bundle.roots.length === 0;
    if (!reactivating && (channel.releaseStatus !== 'active' || channel.activated !== true))
      throw new Error(`${name} is not active. Reload its release status before changing assignments.`);
    if (!hasReleaseAudience(channel))
      throw new Error(`${name} has no verified audience. Open Releases to configure it.`);
    const roots = channel.bundle.roots.filter((item) => releaseArtifactID(item) !== releaseArtifactID(root));
    if (wants) roots.push(root);
    if (!roots.length && (!allowInactive || channel.public))
      throw new Error(
        `Removing this artifact would leave ${name} empty. Edit that release before removing its last artifact.`
      );
    changes.push({
      ...(roots.length ? {} : { inactive: true }),
      key: channel.key,
      description: channel.description || '',
      ...(channel.public === true ? { public: true } : {}),
      policies: channel.policies || [],
      roots,
      expectedRevision: channel.revision,
    });
  }
  return changes;
}

// Index once per release inventory, irrespective of pagination and search.
// This is a preview of declared assignments, never an access decision.
export function otherAssignments(channels, namespace, selectedName) {
  const byArtifact = new Map();
  for (const channel of channels) {
    if (
      channel.key?.namespace !== namespace ||
      releaseName(channel) === selectedName ||
      channel.releaseStatus !== 'active' ||
      channel.activated !== true
    )
      continue;
    for (const root of channel.bundle?.roots || []) {
      const id = releaseArtifactID(root);
      if (!byArtifact.has(id)) byArtifact.set(id, []);
      byArtifact.get(id).push({ channel, root });
    }
  }
  return byArtifact;
}

export function resourceChanges(previous, proposed) {
  const current = new Map(previous.map((r) => [releaseArtifactID(r), r]));
  const changes = [];
  for (const root of proposed) {
    const id = releaseArtifactID(root),
      before = current.get(id);
    if (!before || releaseRootID(before) !== releaseRootID(root)) changes.push({ id, before, after: root });
    current.delete(id);
  }
  for (const [id, before] of current) changes.push({ id, before });
  return changes;
}

// Confirm the destination's exact content before withdrawing the source.
// A failed second CAS leaves both grants visible for an explicit retry.
export function movePlan(source, target, root) {
  if (
    !source ||
    !target ||
    source.key.namespace !== target.key.namespace ||
    source.key.scope !== target.key.scope ||
    releaseName(source) === releaseName(target)
  )
    throw new Error('Choose another release in this namespace.');
  if (!source.bundle?.roots?.some((item) => releaseRootID(item) === releaseRootID(root)))
    throw new Error('The source revision changed. Reload before moving it.');
  return assignmentPlan([target, source], root, [releaseName(target)], { allowInactive: true });
}

const policyIdentity = ({ resource, revision }) =>
  JSON.stringify([resource?.tenant, resource?.kind, resource?.id, resource?.version, revision]);

export async function applyMove(api, plan, scope, onConfirmed) {
  const completed = [];
  for (const item of plan) {
    const { name, namespace } = item.key;
    const input = {
      ...item,
      key: { ...item.key, ...(scope ? { scope } : {}) },
      roots: item.roots.map(({ uri, kind, version, hash }) => ({ uri, kind, version, hash })),
      policies: item.policies.map(({ resource, revision }) => ({ resource, revision })),
    };
    try {
      const saved = await api.publish(input);
      const status = item.inactive ? 'inactive' : 'active';
      if (
        saved?.status !== status ||
        saved.activated !== !item.inactive ||
        saved.channel?.key?.name !== name ||
        saved.channel.key.namespace !== namespace ||
        saved.channel.revision !== item.expectedRevision + 1
      )
        throw new Error('Activation not confirmed.');
      const readback = (await api.list({channelName: name})).find((c) => c.key?.name === name && c.key?.namespace === namespace);
      const actual = new Set((readback?.bundle?.roots || []).map(releaseRootID));
      const audience = new Set((readback?.policies || []).map(policyIdentity));
      if (
        !readback ||
        readback.revision !== saved.channel.revision ||
        (readback.public === true) !== (item.public === true) ||
        audience.size !== item.policies.length ||
        item.policies.some((p) => !audience.has(policyIdentity(p))) ||
        readback.releaseStatus !== status ||
        readback.activated !== !item.inactive ||
        !Array.isArray(readback.bundle?.roots) ||
        !readback.activeBundleHash ||
        readback.activeBundleHash !== saved.channel.activeBundleHash ||
        actual.size !== item.roots.length ||
        item.roots.some((r) => !actual.has(releaseRootID(r)))
      )
        throw new Error('Release readback does not match.');
      completed.push(name);
      onConfirmed?.(readback);
    } catch (error) {
      throw new Error(
        (completed.length ? 'Confirmed ' + completed.join(', ') + '. ' : '') +
          name +
          ' was not confirmed. Reload before retrying. ' +
          error.message,
        { cause: error }
      );
    }
  }
  return completed;
}
