import React from 'react';
import {Dialog as NativeDialog} from '@blueprintjs/core';
import Button from './Button.jsx';
import Typography, {typographyProps} from './Typography.jsx';
import {ForgeThemeBoundary} from './ThemeBoundary.jsx';
import './dialog.css';

/** Shared controlled frame. Native Blueprint retains focus, portals and closing. */
export default function Dialog({busy=false, title, icon: _legacyIcon, children, className='', style,
 canEscapeKeyClose=true, canOutsideClickClose=true, isCloseButtonShown=true, ...props}) {
 // Titles are text only; legacy icon metadata is consumed without rendering.
 const titleId=React.useId();
 const hasTitle=title!=null;
 const frameStyle=!className&&!style?.width&&!style?.minWidth?{maxWidth:'min(520px, calc(100vw - 32px))',...style}:style;
 const boundedStyle=typeof frameStyle?.minWidth==='number'
  ? {...frameStyle,minWidth:`min(${frameStyle.minWidth}px, calc(100vw - 32px))`}:frameStyle;
 return <NativeDialog {...props}
  className={['forge-dialog',className].filter(Boolean).join(' ')}
  aria-labelledby={props['aria-labelledby']??(hasTitle?titleId:undefined)}
  style={boundedStyle}
  canEscapeKeyClose={!busy&&canEscapeKeyClose} canOutsideClickClose={!busy&&canOutsideClickClose}
  {...(hasTitle?{isCloseButtonShown:false}: {})}
  title={hasTitle?<Typography typeRole="heading" id={titleId} className="forge-dialog__title">{title}</Typography>:undefined}>
  {hasTitle&&isCloseButtonShown?<Button className="forge-dialog__close" variant="ghost" size="compact" icon="lucide:x" hideLabel aria-label="Close dialog" disabled={busy} onClick={props.onClose}/>:null}
  <ForgeThemeBoundary presentation="document" windowKey="dialog"><div className="forge-dialog__content" {...typographyProps('body')}>{children}</div></ForgeThemeBoundary>
 </NativeDialog>;
}

/** Confirmation presentation with Blueprint's existing callbacks and cancel defaults. */
export function Alert({cancelButtonText,canEscapeKeyCancel=false,canOutsideClickCancel=false,
 children,className='',confirmButtonText='OK',icon,intent,isOpen=false,loading=false,
 onCancel,onClose,onConfirm,title=confirmButtonText,...props}) {
 const decide=(confirmed,event)=>{(confirmed?onConfirm:onCancel)?.(event);onClose?.(confirmed,event);};
 return <Dialog {...props} role="alertdialog" className={className}
  title={title} icon={icon} isOpen={isOpen} onClose={event=>decide(false,event)}
  isCloseButtonShown={!!cancelButtonText&&!loading}
  canEscapeKeyClose={canEscapeKeyCancel} canOutsideClickClose={canOutsideClickCancel}>
  <div className="bp6-dialog-body">{children}</div>
  <div className="bp6-dialog-footer"><div className="bp6-dialog-footer-actions">
   {cancelButtonText?<Button variant="ghost" disabled={loading} onClick={event=>decide(false,event)}>{cancelButtonText}</Button>:null}
   <Button variant={intent==='danger'?'danger':'primary'} loading={loading} onClick={event=>decide(true,event)}>{confirmButtonText}</Button>
  </div></div>
 </Dialog>;
}
