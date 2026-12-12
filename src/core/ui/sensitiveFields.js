const fieldsByMetadata = new WeakMap();
const emptyFields = new Set();

export function isSensitiveControl(item) {
  return item?.sensitive === true || item?.secret === true ||
    item?.properties?.sensitive === true || item?.properties?.secret === true ||
    /password/i.test([item?.widget, item?.type, item?.properties?.format,
      item?.properties?.type, item?.properties?.inputType].join(' '));
}

export function getSensitiveStateFields(metadata) {
  if (!metadata || typeof metadata !== 'object') return emptyFields;
  const cached = fieldsByMetadata.get(metadata);
  if (cached) return cached;

  const fields = new Set();
  const seen = new WeakSet();
  const visit = node => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (isSensitiveControl(node)) {
      for (const name of [node.dataField, node.bindingPath, node.path, node.id]) {
        if (typeof name === 'string' && name.trim()) fields.add(name.trim().split('.').at(-1).toLowerCase());
      }
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(metadata);
  fieldsByMetadata.set(metadata, fields);
  return fields;
}
