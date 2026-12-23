export const releaseMethods = Object.freeze(['releases/list','releases/candidates','releases/publish','releases/promote','releases/history']);
export const releaseCapability = 'io.viant/artifact-releases/v1';

export function supportsReleaseTools(tools) {
  const names = new Set((Array.isArray(tools) ? tools : []).map(tool => typeof tool === 'string' ? tool : tool?.name));
  return releaseMethods.every(name => names.has(name));
}

export function supportsReleaseExtension(capabilities) {
  const extension = capabilities?.experimental?.[releaseCapability] || capabilities?.extensions?.[releaseCapability] || capabilities?.[releaseCapability];
  return extension?.schemaVersion === 1 && releaseMethods.every(name => extension.methods?.includes(name));
}

const array = (value, field) => {
  if (Array.isArray(value?.[field])) return value[field];
  throw new Error(`Invalid release ${field} response.`);
};

// callTool is the Studio's existing authenticated MCP transport. The verified
// actor and account scope remain server-owned; only namespace/name go on wire.
export function createReleaseMCPAdapter({callTool, namespace, scope = '', listPolicies, createNamedPolicy}) {
  if (typeof callTool !== 'function' || typeof listPolicies !== 'function' || !namespace) throw new TypeError('An authenticated release adapter and selected namespace are required.');
  if (!['','namespace','global'].includes(scope)) throw new TypeError('Invalid release scope.');
  const invoke = (method, input) => callTool(method, scope ? {...input,scope} : input);
  const source = key => scope === 'global' ? {sourceNamespace:key.namespace} : {};
  return {
    createNamedPolicy,
    async list({channelName} = {}) {
      const result = await invoke('releases/list',{namespace,...(channelName ? {name:channelName} : {})});
      return array(result,'channels').map(item => ({...item.channel,bundle:item.bundle,releaseStatus:item.status,activated:item.activated,operationId:item.operationId}));
    },
    async candidates() {
      const result = await invoke('releases/candidates',{namespace});
      return array(result,'artifacts').map(item => ({...item.root,title:item.title}));
    },
    async candidate(uri, version) {
      const response = await invoke('releases/candidates',{namespace,uri,version});
      const matches=array(response,'artifacts');
      const item=matches[0];
      if(matches.length!==1||item?.root?.uri!==uri||item.root.version!==version||!item.root.hash||!item.root.kind)
        throw new Error('The server did not return this exact revision. Check its validation and reload.');
      return item;
    },
    async policies() {
      const result = await listPolicies();
      return Array.isArray(result) ? result : array(result,'policies');
    },
    publish(input) {
      if (scope === 'global' && input.key.namespace !== namespace) throw new Error('Select the source namespace before publishing this channel.');
      return invoke('releases/publish',{namespace,...(input.key.scope?{scope:input.key.scope}:{}),...(input.inactive?{inactive:true}:{}),name:input.key.name,description:input.description,roots:input.roots,...(input.public?{public:true}:{}),policies:input.policies,expectedRevision:input.expectedRevision});
    },
    promote(input) {
      return invoke('releases/promote',{namespace,...source(input.key),name:input.key.name,bundleHash:input.bundleHash,expectedRevision:input.expectedRevision});
    },
    async history(key) {
      const result = await invoke('releases/history',{namespace,...source(key),name:key.name});
      return array(result,'entries').filter(item => item.status === 'active').map(item => ({hash:item.bundleHash,revision:item.revision,description:item.description,activatedAt:item.appliedAt || item.createdAt}));
    },
  };
}
