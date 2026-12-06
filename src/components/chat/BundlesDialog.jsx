import Icon from '../Icon.jsx';
import SharedDialogButton from '../Button.jsx';
import Dialog from '../Dialog.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import {DialogBody, DialogFooter} from '@blueprintjs/core';
import Typography, {typographyProps} from '../Typography.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import './BundlesDialog.css';

const normalizeString = (value) => String(value || '').trim();

export default function BundlesDialog({
  isOpen,
  onClose,
  bundles = [],
  selectedBundleIDs = [],
  onChange,
  disabled = false,
}) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (isOpen) setQuery('');
  }, [isOpen]);

  const selected = useMemo(() => new Set((Array.isArray(selectedBundleIDs) ? selectedBundleIDs : []).map(normalizeString).filter(Boolean)), [selectedBundleIDs]);

  const filtered = useMemo(() => {
    const q = normalizeString(query).toLowerCase();
    const all = Array.isArray(bundles) ? bundles : [];
    if (!q) return all;
    return all.filter(b => {
      const id = normalizeString(b?.id).toLowerCase();
      const label = normalizeString(b?.label).toLowerCase();
      return id.includes(q) || label.includes(q);
    });
  }, [bundles, query]);

  const toggle = (bundleID) => {
    const id = normalizeString(bundleID);
    if (!id) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange?.(Array.from(next));
  };

  return (
    <Dialog isOpen={!!isOpen} onClose={onClose} title="Toolsets" className="forge-toolsets-dialog" style={{width:'min(720px,calc(100vw - 32px))'}}>
      <DialogBody>
        <Typography as="p" typeRole="body" className="forge-toolsets-dialog__intro">Choose the toolsets available to this conversation.</Typography>
        <div className="forge-toolsets-dialog__search">
          <TextInput
            type="search"
            leftIcon={<Icon name="lucide:search" className="bp6-icon"/>}
            data-forge-part="input"
            {...typographyProps('body')}
            aria-label="Search toolsets"
            fill
            placeholder="Search toolsets…"
            value={query}
            onChange={setQuery}
            disabled={disabled}
          />
        </div>

        {!filtered.length && <Typography as="p" typeRole="body" className="forge-toolsets-dialog__empty">{query ? 'No toolsets match your search. Try a different name.' : 'No toolsets are available.'}</Typography>}
        <div className="bundle-dialog-grid" data-testid="bundle-dialog-grid">
          {filtered.map((b) => {
            const id = normalizeString(b?.id);
            if (!id) return null;
            const label = normalizeString(b?.label) || id;
            const iconText = normalizeString(b?.iconText) || label.charAt(0).toUpperCase();
            const toolCount = Array.isArray(b?.tools) ? b.tools.length : 0;
            const isSelected = selected.has(id);
            return (
              <div
                key={id}
                className={`bundle-tile ${isSelected ? 'selected' : ''}`}
                data-testid={`bundle-tile-${id}`}
              >
                <div className="bundle-tile-left">
                  <div className="bundle-tile-icon" aria-hidden="true">{iconText}</div>
                  <div className="bundle-tile-text">
                    <Typography typeRole="label" className="bundle-tile-title">{label}</Typography>
                    <Typography typeRole="metadata" className="bundle-tile-sub">{toolCount} tool{toolCount === 1 ? '' : 's'}</Typography>
                  </div>
                </div>
                <SharedDialogButton
                  variant="ghost"
                  size="compact"
                  hideLabel
                  aria-pressed={isSelected}
                  disabled={disabled}
                  icon={isSelected ? 'lucide:check' : 'lucide:plus'}
                  aria-label={isSelected ? `Remove ${label}` : `Add ${label}`}
                  onClick={() => toggle(id)}
                />
              </div>
            );
          })}
        </div>
      </DialogBody>
      <DialogFooter
        actions={
          <>
            <SharedDialogButton variant="ghost" onClick={onClose}>Close</SharedDialogButton>
          </>
        }
      />
    </Dialog>
  );
}
