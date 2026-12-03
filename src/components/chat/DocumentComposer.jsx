import React, {useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Menu, MenuItem} from '@blueprintjs/core';
import Button from '../Button.jsx';
import DropdownMenu from '../DropdownMenu.jsx';
import MenuField, {MenuFields} from '../MenuField.jsx';
import Popover from '../Popover.jsx';
import {composerMenuPlacement} from './composerMenuPlacement.js';
import Icon from '../Icon.jsx';
import {typographyProps} from '../Typography.jsx';
import {useForgeTheme, usesSharedDesignSystem} from '../ThemeBoundary.jsx';
import CameraCapture from './CameraCapture.jsx';
import UploadChips from './UploadChips.jsx';
import useFileDrop from './useFileDrop.js';
import './documentChat.css';

function Disclosure({icon, label, children, disabled, placementGroup, actionMenu = false}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    useEffect(() => {if (disabled) setOpen(false);}, [disabled]);
    const Panel = actionMenu ? DropdownMenu : Popover;
    const popupKind = actionMenu ? 'menu' : 'dialog';
    // The group chooses direction before either menu opens.
    return <Panel minimal popupKind={popupKind} placement={placementGroup?.placement || 'top-start'} isOpen={open} onInteraction={setOpen}
        disabled={disabled} shouldReturnFocusOnClose popoverClassName="forge-composer-popover"
        targetProps={{onKeyDown: undefined}}
        modifiersCustom={placementGroup ? [{name: 'flip', enabled: false}] : undefined}
        content={actionMenu ? React.cloneElement(children, {id, style: placementGroup ? {maxHeight: placementGroup.maxHeight, overflow: 'auto'} : undefined}) : <div className="forge-composer-group-content" style={placementGroup ? {maxHeight: placementGroup.maxHeight} : undefined}>
            <div id={id} className="forge-composer-options" role="dialog" aria-label={label}>{children}</div>
        </div>}>
        <Button variant="ghost" icon={icon} hideLabel title={label} className="forge-composer-trigger" {...typographyProps('small')}
            aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup={popupKind} disabled={disabled}
            onKeyDown={event => {if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); setOpen(false);}}}/>
    </Panel>;
}

export default function DocumentComposer({renderInput, onSubmit, inputHostRef, draft, attachments = [], onRemoveAttachment, uploads = [], onCancelUpload, onRetryUpload,
    disabled, inputInvalid, showUpload, onDropFiles, onOpenAttach, onCaptureImage, showMic, micOn, toggleMic,
    showAbort, onAbort, submitText, queueTray, usageSummary, usageTooltip,
    agentOptions = [], agentValue, onAgentChange, modelOptions = [], modelValue, onModelChange,
    reasoningOptions = [], reasoningValue, onReasoningChange, autoSelectTools, onAutoSelectToolsChange,
    hasToolsPicker, openBundles, bundlesDialog, showSettings, onOpenSettings}) {
    const theme = useForgeTheme();
    const choice = (label, options, value, change) => {
        if (!options.length) return null;
        const items = options.map(option => ({...option, value: String(option.value ?? option.id), label: option.label || option.name || option.value || option.id}));
        if (!items.some(option => option.value === String(value || ''))) items.unshift({value: '', label: 'Default'});
        return <MenuField label={label} items={items} value={value || ''} onChange={change} disabled={disabled}/>;
    };
    const hasChoices = !!(agentOptions.length || modelOptions.length || reasoningOptions.length);
    const showTools = !!(agentOptions.length || modelOptions.length || reasoningOptions.length || hasToolsPicker || showSettings);
    const attachContent = <Menu role="menu" aria-label="Attachments">
        <MenuItem text="Upload a file" icon={<Icon name="lucide:paperclip"/>}
            className="forge-composer-attachment-action" disabled={disabled} onClick={onOpenAttach}/>
        {typeof onCaptureImage === 'function' ? <CameraCapture disabled={disabled} onCapture={onCaptureImage} documentAppearance/> : null}
    </Menu>;
    const toolsContent = <>
        {hasChoices ? <MenuFields>
            {choice('Agent', agentOptions, agentValue, onAgentChange)}
            {choice('Model', modelOptions, modelValue, onModelChange)}
            {choice('Reasoning', reasoningOptions, reasoningValue, onReasoningChange)}
        </MenuFields> : null}
        {hasToolsPicker ? <label className="forge-composer-auto-tools" {...typographyProps('body')}><input type="checkbox" checked={!!autoSelectTools} disabled={disabled} onChange={event => onAutoSelectToolsChange?.(event.target.checked)}/>Auto tools</label> : null}
        {hasToolsPicker || showSettings ? <Menu aria-label="Tool actions">
            {hasToolsPicker ? <MenuItem text="Choose toolsets" disabled={disabled || !!autoSelectTools} onClick={openBundles} shouldDismissPopover={false}/> : null}
            {showSettings ? <MenuItem text="Settings" icon={<Icon name="lucide:settings"/>} disabled={disabled} onClick={onOpenSettings}/> : null}
        </Menu> : null}
        {usageSummary ? <span {...typographyProps('metadata')} title={usageTooltip}>{usageSummary}</span> : null}
    </>;
    const toolbar = useRef(null);
    const attachMeasure = useRef(null);
    const toolsMeasure = useRef(null);
    const [placementGroup, setPlacementGroup] = useState(null);
    const updatePlacement = useCallback(() => {
        const panels = [attachMeasure.current, toolsMeasure.current].filter(Boolean);
        if (!toolbar.current || !panels.length) return;
        const viewport = window.visualViewport || {offsetTop: 0, height: window.innerHeight};
        const height = Math.max(...panels.map(panel => panel.scrollHeight));
        const next = composerMenuPlacement(toolbar.current.getBoundingClientRect(), height, viewport);
        setPlacementGroup(previous => previous?.placement === next.placement && previous?.maxHeight === next.maxHeight ? previous : next);
    }, []);
    useLayoutEffect(updatePlacement);
    useLayoutEffect(() => {
        const panels = [attachMeasure.current, toolsMeasure.current].filter(Boolean);
        if (!panels.length) return;
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePlacement);
        for (const node of [...panels, toolbar.current.closest('form')]) observer?.observe(node);
        window.addEventListener('resize', updatePlacement);
        document.addEventListener('scroll', updatePlacement, true);
        window.visualViewport?.addEventListener('resize', updatePlacement);
        window.visualViewport?.addEventListener('scroll', updatePlacement);
        updatePlacement();
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', updatePlacement);
            document.removeEventListener('scroll', updatePlacement, true);
            window.visualViewport?.removeEventListener('resize', updatePlacement);
            window.visualViewport?.removeEventListener('scroll', updatePlacement);
        };
    }, [showUpload, showTools, updatePlacement]);
    const [keyboardFocus, setKeyboardFocus] = useState(false);
    const {fileDrag, dropHandlers} = useFileDrop(onDropFiles, showUpload && !disabled);
    useEffect(() => {
        if (usesSharedDesignSystem(theme)) return;
        const key = event => {if (event.key === 'Tab') setKeyboardFocus(true);};
        document.addEventListener('keydown', key);
        return () => document.removeEventListener('keydown', key);
    }, [theme?.themeId]);
    const instructionsId = useId();
    const canSend = !disabled && !inputInvalid && (!!String(draft).trim() || attachments.length > 0);
    return <form className={`chat-composer forge-document-composer${!usesSharedDesignSystem(theme) && keyboardFocus ? ' is-keyboard-focus' : ''}`} onPointerDownCapture={usesSharedDesignSystem(theme) ? undefined : () => setKeyboardFocus(false)} data-testid="chat-composer" onSubmit={onSubmit}>
        {queueTray}
        <div className={`forge-document-composer-shell${fileDrag ? ' is-file-dragging' : ''}`} data-testid="chat-composer-shell" {...dropHandlers}>
            {fileDrag ? <div className="forge-composer-file-drop" role="status" {...typographyProps('label')}>
                <Icon name="lucide:paperclip"/><span>Drop files to upload</span>
            </div> : null}
            <UploadChips uploads={uploads} attachments={attachments} onRemove={onRemoveAttachment}
                onCancel={onCancelUpload} onRetry={showUpload ? onRetryUpload : undefined} disabled={disabled}/>
            <div ref={inputHostRef} className="forge-document-input">{renderInput({className: 'forge-document-textarea', documentAppearance: true, describedBy: instructionsId})}</div>
            <div ref={toolbar} className="forge-document-toolbar" data-testid="chat-composer-bar">
                {showUpload ? <Disclosure actionMenu label="Add photos or files" icon="lucide:plus" disabled={disabled} placementGroup={placementGroup}>{attachContent}</Disclosure> : null}
                {showTools ? <Disclosure label="Tools" icon="lucide:sliders-horizontal" disabled={disabled} placementGroup={placementGroup}>{toolsContent}</Disclosure> : null}
                <div className="forge-document-submit">
                    {showMic ? <Button variant="ghost" icon={micOn ? 'lucide:square' : 'lucide:mic'} hideLabel aria-label={micOn ? 'Disable mic' : 'Enable mic'} aria-pressed={micOn} disabled={disabled} data-testid="chat-composer-mic" onClick={toggleMic}/> : null}
                    {showAbort ? <Button variant="primary" icon="lucide:square" hideLabel className="forge-document-send" aria-label="Stop response" title="Stop response" data-testid="chat-composer-abort" onClick={onAbort}/>
                        : <Button variant="primary" icon="lucide:arrow-up" hideLabel className="forge-document-send" type="submit" aria-label={submitText} title={submitText} disabled={!canSend} data-testid="chat-composer-send"/>}
                </div>
            </div>
        </div>
        <div className="forge-composer-measure forge-composer-popover" aria-hidden="true" inert="">
            {showUpload ? <div ref={attachMeasure}>{attachContent}</div> : null}
            {showTools ? <div ref={toolsMeasure} className="forge-composer-options">{toolsContent}</div> : null}
        </div>
        <span id={instructionsId} className="forge-composer-instructions">Enter sends your message. Shift+Enter adds a new line.</span>
        {bundlesDialog}
    </form>;
}
