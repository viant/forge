import React, {useId} from 'react';
import Button from '../../Button.jsx';
import ScrollArea from '../../ScrollArea.jsx';
import ListPageDrawer, {ListPageDrawerBody, ListPageDrawerFooter, listPageDrawerSizes} from '../../table/ListPageDrawer.jsx';
import './detailsPage.css';

export function DetailsSettingsDrawerBody({children}) {
    return <ListPageDrawerBody>
        <ScrollArea className="forge-details-drawer-scroll" tabIndex={0} role="region" aria-label="Settings fields">
            {children}
        </ScrollArea>
    </ListPageDrawerBody>;
}

export function DetailsSettingsEditDrawer({title, accessibleTitle, isOpen, onClose, onApply, applyDisabled, children}) {
    const formId = useId();
    const submit = event => {
        event.preventDefault();
        if (!applyDisabled) onApply();
    };

    return <ListPageDrawer title={title} accessibleTitle={accessibleTitle} isOpen={isOpen}
        onClose={onClose} size={listPageDrawerSizes.medium} className="forge-details-drawer">
        <DetailsSettingsDrawerBody>
            <form id={formId} className="forge-details-editor-sections" onSubmit={submit}>
                {children}
            </form>
        </DetailsSettingsDrawerBody>
        <ListPageDrawerFooter actions={<>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button form={formId} type="submit" variant="primary" disabled={applyDisabled}>Apply Changes</Button>
        </>}/>
    </ListPageDrawer>;
}
