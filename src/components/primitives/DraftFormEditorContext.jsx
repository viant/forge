import React from 'react';

// A form editor supplies presentation slots, never validation or save rules.
// Table-only behavior continues to use useInlineDrawerEditor.
export const DraftFormEditorContext = React.createContext(null);

export function useDraftFormEditor(containerId) {
    const editor = React.useContext(DraftFormEditorContext);
    return editor?.kind === 'form'
        ? editor.ownerId && editor.ownerId === containerId ? editor : null
        : editor;
}
