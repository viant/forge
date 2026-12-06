import React from 'react';
import Dialog from '../Dialog.jsx';
import Button from '../Button.jsx';
import {TextArea} from '@blueprintjs/core';
import FormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';
import {typographyProps} from '../Typography.jsx';

// The queue owner retains editing and submission; this is only its controlled UI.
export default function QueuedRequestDialog({request,onChange,onCancel,onSave}) {
 const labelId=React.useId(),input=React.useRef(null);
 return <Dialog isOpen={!!request} title="Edit queued request" onClose={onCancel} onOpened={()=>input.current?.focus()}>
  <div className="bp6-dialog-body"><FormGroup label="Request" labelFor={labelId}><TextArea fill inputRef={input} id={labelId} value={request?.content||''} rows={5} onChange={event=>onChange(event.target.value)} className="forge-textarea forge-textarea--resizable" data-forge-part="input" {...typographyProps('body')}/></FormGroup></div>
  <div className="bp6-dialog-footer"><div className="bp6-dialog-footer-actions"><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button variant="primary" onClick={onSave}>Save changes</Button></div></div>
 </Dialog>;
}
