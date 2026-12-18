import MissingDataSourceBoundary from './MissingDataSourceBoundary.jsx';
// src/components/WindowLayout.jsx
import React from 'react';
import LayoutRenderer from './LayoutRenderer';

export function resolveWindowLayoutContext(context) {
    if (context?.signals) {
        return context;
    }
    const defaultRef = String(context?.identity?.dataSourceRef || '').trim();
    if (!defaultRef || typeof context?.Context !== 'function') {
        return context;
    }
    return context.Context(defaultRef);
}

export function resolveWindowLayoutOverflow(content, fillParent = true) {
    if (!fillParent) return 'visible';
    if (content?.sizingMode === 'fill' && content?.scrollMode !== 'self') return 'hidden';
    if (String(content?.scrollMode || '').trim().toLowerCase() === 'self') return 'auto';
    // Split panels need the viewport height; content-height collapses them.
    if (content?.layout?.kind === 'split' || content?.layout?.divider?.visible === true) return 'hidden';
    if (content?.sizingMode === 'content') return 'auto';
    if (!content?.dashboard && Array.isArray(content?.containers) && content.containers.length > 1) return 'auto';
    return 'hidden';
}

const WindowLayout = ({
                          title,
                          context,
                          metadata,
                          renderLayout,
                          contentOverride = null,
                          onClose,
                          isInTab = false,
                          fillParent = true,
                      }) => {
    const renderContext = resolveWindowLayoutContext(context);
    const {view} = renderContext;
    if (!view) {
        return <div>No view defined.</div>;
    }
    const content = contentOverride || view.content;
    if (!content) {
        return <div>No content defined in view.</div>;
    }

    const overflow = resolveWindowLayoutOverflow(content, fillParent);
    // The window viewport owns root scrolling; the root must not duplicate it.
    const layoutContent = overflow === 'auto' ? {...content, scrollMode: 'parent'} : content;
    const style = {
        flex: fillParent ? 1 : '0 0 auto',
        display: 'flex',
        flexDirection: 'column',
        padding: '0',
        height: 'auto',
        width: '100%',
        minHeight: fillParent ? 0 : 'max-content',
        minWidth: 0,
        overflow,
        overscrollBehavior: overflow === 'auto' ? 'contain' : undefined,
    };
    return (
        <div

            className="window-layout"
            style={style}
        >
            {renderLayout ? renderLayout({context: renderContext, metadata}) : <LayoutRenderer
                context={renderContext}
                container={layoutContent}
                sizingMode={!fillParent || overflow === 'auto' ? 'content' : 'fill'}
            />}
        </div>
    );
};

export default function WindowLayoutBoundary(props) {
    return <MissingDataSourceBoundary metadata={props.context?.metadata} reference={props.context?.identity?.dataSourceRef}><WindowLayout {...props}/></MissingDataSourceBoundary>;
}
