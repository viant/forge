import React from 'react';
import {Button, FileInput} from '@blueprintjs/core';
import Icon from './Icon.jsx';
import {useForgeTheme, usesSharedDesignSystem} from './ThemeBoundary.jsx';
import './filePicker.css';

// The caller owns selection, validation and any file transfer.
export default function FilePicker({selectedName, multiple, emptyMessage, disabled, inputProps,
    onInputChange, onClear, style, children}) {
    const shared = usesSharedDesignSystem(useForgeTheme());
    const placeholder = emptyMessage || (shared ? (multiple ? 'Choose files' : 'Choose a file') : 'No file selected');
    const label = selectedName || placeholder;
    return <div className="forge-file-control" style={style}>
        <FileInput
            fill
            className="forge-file-control__input"
            text={shared ? <>
                <Icon className="forge-file-control__icon" name={selectedName ? 'lucide:file-text' : 'lucide:upload'}/>
                <span className="forge-file-control__name" title={selectedName || undefined}>{label}</span>
            </> : label}
            buttonText="Browse"
            hasSelection={!!selectedName}
            disabled={disabled}
            inputProps={{...inputProps, multiple}}
            onInputChange={onInputChange}
        />
        {selectedName && onClear ? <Button
            className={shared ? 'forge-button forge-button--icon-only forge-file-control__clear' : undefined}
            data-forge-variant={shared ? 'ghost' : undefined}
            data-forge-size={shared ? 'compact' : undefined}
            minimal
            small
            icon={shared ? <Icon name="lucide:x"/> : 'cross'}
            aria-label="Clear selected file"
            title="Clear selected file"
            disabled={disabled}
            onClick={onClear}
        /> : null}
        {children}
    </div>;
}
