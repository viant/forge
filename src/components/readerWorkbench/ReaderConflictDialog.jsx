import Icon from '../Icon.jsx';
import {typographyProps} from '../Typography.jsx';
import SharedDialogButton from '../Button.jsx';
import {WorkbenchDialog as Dialog} from './WorkbenchMutationContext.jsx';
import React from 'react';
import {Callout, DialogBody, DialogFooter} from '@blueprintjs/core';

export function ReaderConflictDialog({ conflict, reloading, onReview, onReload }) {
  return <Dialog portalClassName="forge-reader-workbench-dialog" className="studio-connector-dialog studio-conflict-dialog" isOpen={Boolean(conflict)} onClose={onReview} title="Reader changed elsewhere" icon="warning-sign" canOutsideClickClose={!reloading} canEscapeKeyClose={!reloading}>
    <DialogBody>
      <p className="studio-dialog-lead">The source has changed since you opened this editor. Your draft is still open. Review or copy it before reloading.</p>
      <Callout {...typographyProps('body')} data-forge-status="warning" icon={<Icon className="bp6-icon" name="lucide:info"/>} title="Latest draft was not overwritten" role="alert">{conflict?.message || 'The reader source revision no longer matches.'}</Callout>
      <p className="studio-conflict-impact"><strong>Reload latest</strong> closes the current authoring window and discards its unsaved form values. Published runtime state is unchanged.</p>
    </DialogBody>
    <DialogFooter actions={<><SharedDialogButton variant="ghost" onClick={onReview} disabled={reloading}>Review my draft</SharedDialogButton><SharedDialogButton variant="primary" icon="refresh" loading={reloading} onClick={onReload}>Reload latest</SharedDialogButton></>}/>
  </Dialog>;
}
