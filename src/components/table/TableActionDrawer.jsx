import React, {createContext, useCallback, useContext, useLayoutEffect, useRef, useState} from 'react';
import ListPageDrawer, {ListPageDrawerBody, ListPageDrawerSearch, ListPageDrawerTitle} from './ListPageDrawer.jsx';
import {useSignals} from '@preact/signals-react/runtime';
import {findDialogSignal} from '../../core/store/signals.js';
import Typography from '../Typography.jsx';
import TableEditReview from '../TableEditReview.jsx';
import {formatDataSourceError} from '../../utils/dataSourceError.js';
import {DraftFormEditorContext} from '../primitives/DraftFormEditorContext.jsx';

const TableActionDrawerContext = createContext(null);

export const useTableActionDrawer = () => useContext(TableActionDrawerContext);

export const useInlineDrawerEditor = () => {
    const editor = useContext(DraftFormEditorContext);
    return editor?.kind === 'table' ? editor : null;
};

export function InlineDrawerFooterTarget() {
    const editor = useInlineDrawerEditor();
    return <div className="forge-drawer-draft-actions" ref={editor?.setFooterTarget}/>;
}

export function TableActionDrawerEditor({close, closeDisabled, dialogId, children}) {
    const {registerClose, setCloseDisabled, showSuccess} = useTableActionDrawer();
    const [footerTarget, setFooterTarget] = useState(null);
    useLayoutEffect(() => registerClose(close), [registerClose, close]);
    useLayoutEffect(() => setCloseDisabled(closeDisabled), [setCloseDisabled, closeDisabled]);
    const closeOnSuccess = async canClose => {
        const closed = await close(canClose);
        if (closed) showSuccess();
        return closed;
    };
    return <DraftFormEditorContext.Provider value={{kind: 'table', footerTarget, setFooterTarget, dialogId, closeOnSuccess}}>
        {children}
    </DraftFormEditorContext.Provider>;
}

export default function TableActionDrawerProvider({windowId, dialogs, renderEditor, children}) {
    useSignals();
    const [session, setSession] = useState(null);
    const [query, setQuery] = useState('');
    const fieldScroll = useRef(null);
    const [feedbackTarget, setFeedbackTarget] = useState(null);
    const [closeDisabled, setCloseDisabled] = useState(false);
    const [saveFeedback, setSaveFeedback] = useState(null);
    const showSuccess = useCallback(() => setSaveFeedback(current => ({
        id: (current?.id || 0) + 1, phase: 'succeeded',
    })), []);
    const showFailure = useCallback(error => setSaveFeedback(current => ({
        id: (current?.id || 0) + 1, phase: 'failed',
        message: formatDataSourceError(error) || 'Changes could not be applied.',
    })), []);
    const opener = useRef(null);
    // A successful close can render the picker before the close promise resolves.
    // Keep the choice's identity until another choice or drawer takes ownership.
    const lastChoice = useRef(null);
    const editorClose = useRef(null);
    const titleFocus = useRef(null);
    const previousEditor = useRef(null);
    const registerClose = useCallback(callback => {
        editorClose.current = callback;
        return () => {
            if (editorClose.current === callback) editorClose.current = null;
        };
    }, []);
    const readOpenDialogs = tracked => (dialogs || []).map(dialog => dialog.id).filter(id => {
        const signal = findDialogSignal(`${windowId}Dialog${id}`);
        return (tracked ? signal?.value : signal?.peek())?.open;
    });
    const currentDialogs = session?.field ? readOpenDialogs(true) : [];
    const openedEditor = session?.field && !session.editor
        ? currentDialogs.find(id => !session.field.preexisting.includes(id))
        : undefined;
    const editor = openedEditor || (currentDialogs.includes(session?.editor) ? session.editor : undefined);

    useLayoutEffect(() => {
        if (openedEditor) {
            setSession(current => current === session ? {...current, editor: openedEditor} : current);
        } else if (session?.editor && !editor) {
            setQuery('');
            setSaveFeedback(current => current?.phase === 'failed' ? null : current);
            setSession(current => current === session ? {...current, field: null, editor: null} : current);
        }
    }, [session, editor, openedEditor]);

    useLayoutEffect(() => {
        if (editor === previousEditor.current) return;
        titleFocus.current?.focus({preventScroll: true});
        previousEditor.current = editor;
    }, [editor]);

    const close = () => {
        opener.current = null;
        lastChoice.current = null;
        setSession(null);
        setCloseDisabled(false);
        setSaveFeedback(null);
        const restore = session?.returnFocus;
        if (restore) requestAnimationFrame(restore);
    };
    const open = request => {
        opener.current = null;
        lastChoice.current = null;
        setSession(request);
        setSaveFeedback(null);
        setQuery('');
        setCloseDisabled(false);
    };
    const choose = (label, invoke) => {
        if (opener.current) return false;
        const field = {label, preexisting: readOpenDialogs(false)};
        lastChoice.current = field;
        opener.current = field;
        setSaveFeedback(current => current?.phase === 'failed' ? null : current);
        setSession(current => current && {...current, field, error: false});
        const complete = () => {
            if (opener.current !== field) return;
            opener.current = null;
            // An awaited native editor can resolve after closing. The signal
            // transition owns returning to the field list in that case.
            if (readOpenDialogs(false).some(id => !field.preexisting.includes(id))) return;
            setSession(current => current?.field === field && !current.editor
                ? {...current, field: null, error: true} : current);
        };
        try {
            const result = invoke(() => opener.current === field);
            if (result && typeof result.then === 'function') Promise.resolve(result).then(complete, complete);
            else complete();
            return result;
        } catch (_) {
            complete();
            return false;
        }
    };

    const dismissEditor = async requestClose => {
        const field = session?.field;
        if (!field || field !== lastChoice.current || closeDisabled) return false;
        if (!await requestClose?.() || field !== lastChoice.current) return false;
        close();
        return true;
    };
    const dismiss = () => editor ? dismissEditor(editorClose.current) : close();
    const blocked = !!editor && closeDisabled;
    const editorTitle = editor ? session.field.label : null;
    return <TableActionDrawerContext.Provider value={{
        open, feedbackTarget, registerClose, setCloseDisabled, showSuccess, showFailure, dismissEditor,
    }}>
        {children(editor)}
        {session && <ListPageDrawer isOpen onClose={dismiss} accessibleTitle={editorTitle}
            title={<span ref={titleFocus} tabIndex={-1}>
                <ListPageDrawerTitle title={editorTitle || session.title}
                    onBack={editor ? () => editorClose.current?.() : undefined}
                    backDisabled={blocked} backLabel="Back to available fields"/>
            </span>}
            isCloseButtonShown={!blocked} canEscapeKeyClose={!blocked} canOutsideClickClose={!blocked}
            shouldReturnFocusOnClose={false}>
            {editor ? renderEditor(editor) : <ListPageDrawerBody>
                <ListPageDrawerSearch label="Search fields" value={query} onChange={value => {
                    setQuery(value);
                    if (fieldScroll.current) fieldScroll.current.scrollTop = 0;
                }}/>
                <div className="forge-drawer-scroll" ref={fieldScroll}>
                    <section className="forge-drawer-section">
                        <Typography as="h3" typeRole="label" className="forge-drawer-section-label">Available Fields</Typography>
                        {session.renderFields(choose, !!session.field, query)}
                    </section>
                    {session.field && <Typography as="p" typeRole="body" role="status">Opening field editor…</Typography>}
                    {session.error && <Typography as="p" typeRole="body" role="alert">The field editor could not open. Try again.</Typography>}
                </div>
            </ListPageDrawerBody>}
            <div className="forge-list-page-drawer__feedback" ref={setFeedbackTarget}>
                {saveFeedback && <TableEditReview key={saveFeedback.id} changeCount={0}
                    phase={saveFeedback.phase} failureMessage={saveFeedback.message}/>}
            </div>
        </ListPageDrawer>}
    </TableActionDrawerContext.Provider>;
}
