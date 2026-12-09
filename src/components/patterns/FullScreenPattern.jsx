import React, {forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState} from 'react';
import {ResizeSensor, Tooltip} from '@blueprintjs/core';
import Button from '../Button.jsx';
import Icon from '../Icon.jsx';
import Typography, {typographyProps} from '../Typography.jsx';
import ScrollArea from '../ScrollArea.jsx';
import {DocumentPresentationContext} from '../documentPresentation.js';
import SectionPattern from './SectionPattern.jsx';
import './FullScreenPattern.css';

// The native resize/tooltip owners also serve truncated drawer choices. Keep the
// destination itself as the target, with no extra wrapper or keyboard stop.
function FullScreenDestination({section, index, count, current, controls, onClick}) {
    const text = useRef(null);
    const [overflowing, setOverflowing] = useState(false);
    const measure = useCallback(() => {
        const node = text.current;
        setOverflowing(!!node && node.scrollWidth > node.clientWidth);
    }, []);
    useEffect(measure, [measure, section.title]);
    return <Tooltip content={section.title} disabled={!overflowing} minimal position="bottom-left"
        renderTarget={({isOpen, ...targetProps}) => <Button {...targetProps} variant="ghost"
            className={[targetProps.className, 'forge-fullscreen-destination'].filter(Boolean).join(' ')}
            aria-controls={controls} aria-current={current ? 'location' : undefined}
            aria-label={`${index + 1}. ${section.title}${count ? `, ${count} ${count === 1 ? 'field needs' : 'fields need'} attention` : ''}`}
            data-invalid={count ? 'true' : undefined} onClick={onClick}>
            <span className="forge-fullscreen-number" aria-hidden="true">{count ? <Icon name="lucide:circle-alert"/> : index + 1}</span>
            <span className="forge-fullscreen-destination-copy"><ResizeSensor targetRef={text} onResize={measure}>
                <span ref={text} {...typographyProps('section')}>{section.title}</span>
            </ResizeSensor></span>
        </Button>}/>;
}

/** Native Dialog owns modality; the producer retains validation, drafts and actions. */
const FullScreenPattern = forwardRef(function FullScreenPattern({
    as: Root = 'div', rootRef, title, titleId, closeLabel, onClose, closeDisabled = false,
    sections = [], footer, beforeSections, brand, className = '', onChangeCapture, ...props
}, ref) {
    const id = useId();
    const bodyRef = useRef(null), outlineRef = useRef(null), sectionRefs = useRef({});
    const sectionJump = useRef(null);
    const [active, setActive] = useState(sections[0]?.id);
    const sectionErrors = section => Number(section.errorCount || 0);
    useEffect(() => {
        const nav = outlineRef.current;
        const current = nav?.querySelector('[aria-current="location"]');
        if (!current || nav.scrollWidth <= nav.clientWidth) return;
        const bounds = nav.getBoundingClientRect(), item = current.getBoundingClientRect();
        const gutter = parseFloat(getComputedStyle(nav).paddingInlineStart) || 0;
        const overflow = item.left < bounds.left + gutter ? item.left - bounds.left - gutter
            : item.right > bounds.right - gutter ? item.right - bounds.right + gutter : 0;
        if (overflow) nav.scrollTo({left: nav.scrollLeft + overflow, behavior: 'instant'});
    }, [active]);

    const goToSection = (section, field) => {
        const node = sectionRefs.current[section];
        const viewport = bodyRef.current;
        setActive(section);
        (field || node?.querySelector('input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]'))?.focus({preventScroll: true});
        if (node && viewport) {
            const viewportStyle = getComputedStyle(viewport);
            const bounds = viewport.getBoundingClientRect();
            const inset = parseFloat(viewportStyle.scrollPaddingTop) || 0;
            const margin = parseFloat(getComputedStyle(node).scrollMarginTop) || 0;
            const sectionTop = viewport.scrollTop + node.getBoundingClientRect().top - bounds.top - inset - margin;
            const bottomInset = parseFloat(viewportStyle.scrollPaddingBottom) || 0;
            const fieldBottom = field
                ? viewport.scrollTop + field.getBoundingClientRect().bottom - bounds.bottom + bottomInset
                : sectionTop;
            const top = Math.max(0, Math.min(viewport.scrollHeight - viewport.clientHeight,
                Math.max(sectionTop, fieldBottom)));
            sectionJump.current = Math.abs(viewport.scrollTop - top) > 1 ? {section, top} : null;
            viewport.scrollTo({top, behavior: 'instant'});
        }
    };
    const followScroll = event => {
        const viewport = event.currentTarget;
        const jump = sectionJump.current;
        sectionJump.current = null;
        // A native instant jump still emits scroll; retain its requested section
        // when two destinations share a position clamped to the bottom.
        if (jump && Math.abs(viewport.scrollTop - jump.top) <= 1) {
            setActive(jump.section);
            return;
        }
        if (viewport.scrollHeight <= viewport.clientHeight) return;
        // The final card may not reach the top before the native scroll ends.
        if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1) {
            setActive(sections[sections.length - 1]?.id);
            return;
        }
        const inset = parseFloat(getComputedStyle(viewport).scrollPaddingTop) || 0;
        // Track the upper quarter of the unobscured reading area, so a middle
        // card can become current even in a tall window where it cannot top-align.
        const top = viewport.getBoundingClientRect().top + inset + Math.max(0, viewport.clientHeight - inset) / 4;
        const current = sections.reduce((visible, section) => {
            const node = sectionRefs.current[section.id];
            const margin = node ? parseFloat(getComputedStyle(node).scrollMarginTop) || 0 : 0;
            return node && node.getBoundingClientRect().top <= top + margin + 1 ? section.id : visible;
        }, sections[0]?.id);
        setActive(current);
    };

    // Native visibility can resolve after a dialog opens. Reconcile its outline
    // with the same focused section/scroll owner when the visible groups change.
    const sectionIds = sections.map(section => section.id).join('\u0000');
    useLayoutEffect(() => {
        const viewport = bodyRef.current;
        if (!viewport) return;
        const focused = document.activeElement?.closest?.('[data-fullscreen-section]');
        if (focused && viewport.contains(focused)) setActive(focused.dataset.fullscreenSection);
        else followScroll({currentTarget: viewport});
    }, [sectionIds]);

    useImperativeHandle(ref, () => ({focusSection: goToSection}));
    return <Root {...props} ref={rootRef} className={`forge-fullscreen-form ${className}`.trim()}
        onChangeCapture={event => {
            const section = event.target.closest('[data-fullscreen-section]');
            if (section) setActive(section.dataset.fullscreenSection);
            onChangeCapture?.(event);
        }}>
        <header className="forge-fullscreen-header">
            {brand === undefined ? <span className="forge-fullscreen-brand" aria-hidden="true"><Icon name="lucide:layers"/></span> : brand ? <span className="forge-fullscreen-brand-slot" aria-hidden="true">{brand}</span> : null}
            <Typography as="h2" typeRole="heading" id={titleId} tabIndex={-1} data-fullscreen-title>{title}</Typography>
            <Button variant="ghost" icon="lucide:x" hideLabel aria-label={closeLabel || `Close ${title}`}
                disabled={closeDisabled} onClick={onClose}/>
        </header>
        <ScrollArea ref={bodyRef} className="forge-fullscreen-body" onScroll={followScroll}>
            {beforeSections}
            <div className="forge-fullscreen-content">
                <nav ref={outlineRef} className="forge-fullscreen-outline" aria-label="Form sections">
                    <ol>{sections.map((section, index) => {
                        const count = sectionErrors(section);
                        return <li key={section.id}><FullScreenDestination section={section} index={index} count={count}
                            current={active === section.id} controls={`${id}-${section.id}`}
                            onClick={() => goToSection(section.id)}/></li>;
                    })}</ol>
                </nav>
                <DocumentPresentationContext.Provider value={true}>
                    <div className="forge-fullscreen-sections">{sections.map((section, index) => <div key={section.id}
                        id={`${id}-${section.id}`} data-fullscreen-section={section.id}
                        ref={node => {sectionRefs.current[section.id] = node;}} onFocusCapture={() => setActive(section.id)}>
                        <SectionPattern className="forge-fullscreen-section" appearance="primary" collapsible={false}
                            title={<span className="forge-fullscreen-section-title" data-invalid={sectionErrors(section) ? 'true' : undefined}>
                                <span className="forge-fullscreen-number" aria-hidden="true">{sectionErrors(section) ? <Icon name="lucide:circle-alert"/> : index + 1}</span>
                                <Typography typeRole="section">{section.title}</Typography></span>}>
                            <div className="forge-fullscreen-fields">{section.content}</div>
                        </SectionPattern>
                    </div>)}</div>
                </DocumentPresentationContext.Provider>
            </div>
        </ScrollArea>
        <footer className="forge-fullscreen-footer"><div className="forge-fullscreen-footer-content">
            <div className="forge-fullscreen-actions">{footer}</div>
        </div></footer>
    </Root>;
});

export default FullScreenPattern;
