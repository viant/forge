import {Classes} from '@blueprintjs/core';

// For one closing frame, Blueprint can blur the very field we are restoring.
// Only that field's transfer to this trigger is an intermediate blur.
const closingSelects = new WeakMap();

export function isSelectFocusRestore(event) {
 return closingSelects.get(event.relatedTarget)?.next === event.target;
}

// Blueprint Select restores its old trigger in the next animation frame. Keep
// that keyboard behavior, but preserve a control the user has already moved to.
export function preserveSelectExternalFocus(popover, trigger, schedule = requestAnimationFrame) {
 const doc=trigger?.ownerDocument;if(!doc)return;
 // The enclosing dialog may briefly refocus a trap as the popup closes.
 const external=element=>element&&element!==doc.body&&element!==trigger&&!popover?.contains(element)
  &&!element.classList.contains(Classes.OVERLAY_START_FOCUS_TRAP)
  &&!element.classList.contains(Classes.OVERLAY_END_FOCUS_TRAP);
 const pending = {next: external(doc.activeElement) ? doc.activeElement : null};
 closingSelects.set(trigger, pending);
 const changed=event=>{if(external(event.target))pending.next=event.target;};
 doc.addEventListener('focusin',changed,true);
 schedule(()=>{
  doc.removeEventListener('focusin',changed,true);
  if (closingSelects.get(trigger) !== pending) return;
  closingSelects.delete(trigger);
  const {next} = pending;
  if(next?.isConnected&&(doc.activeElement===trigger||popover?.contains(doc.activeElement)||doc.activeElement===doc.body))next.focus();
 });
}
