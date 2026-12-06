import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import {ReaderResourcesDialog} from './ReaderResourcesDialog.jsx';

it('offers no save while switching to a resource revision that is still loading', async () => {
    const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const report = {id: 'sample', ownerPackage: 'sample'};
    const snapshot = (number, revision) => ({
        version: {versionNo: number, sourceRevision: revision},
        files: [{resourceId: `file-${number}`, namespace: 'sample.docs', resourcePath: 'query.dql', content: 'SELECT 1'}],
        folders: [],
        skills: [],
    });
    let finishRead;
    const pending = new Promise(resolve => { finishRead = resolve; });
    const api = {
        getResources: vi.fn().mockResolvedValueOnce(snapshot(1, 'first')).mockReturnValueOnce(pending)
            .mockResolvedValue(snapshot(2, 'fresh')),
        upsertResourceFile: vi.fn().mockResolvedValue({}),
    };
    const render = versionNo => root.render(<ReaderResourcesDialog
        isOpen mode="resources" api={api} report={report}
        version={{versionNo, state: 'draft'}} onClose={() => {}}
    />);
    const button = label => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === label);

    try {
        await act(async () => render(1));
        expect(button('Update file')).toBeDefined();
        await act(async () => render(2));
        expect(api.getResources).toHaveBeenLastCalledWith('sample', 2);
        expect(document.body.textContent).toContain('Loading versioned resources…');
        expect(button('Close')?.disabled).toBe(false);
        expect(button('Update file')).toBeUndefined();
        expect(api.upsertResourceFile).not.toHaveBeenCalled();

        await act(async () => finishRead(snapshot(2, 'fresh')));
        await act(async () => button('Update file').click());
        expect(api.upsertResourceFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            reportId: 'sample', versionNo: 2, expectedSourceRevision: 'fresh', resourceId: 'file-2',
        }));
    } finally {
        await act(async () => root.unmount());
        host.remove();
        globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
});
