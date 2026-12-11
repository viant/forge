/* Public Forge pattern library.
 *
 * Patterns are composition-level contracts: they define the structure and
 * interaction model that hosts reuse, while semantic values remain supplied
 * by the active workspace/application theme.
 */
export {default as SampleDashboard} from './SampleDashboard.jsx';
export {default as SectionPattern} from './SectionPattern.jsx';
export {default as ListPagePattern} from './ListPagePattern.jsx';
export {default as FullScreenPattern} from './FullScreenPattern.jsx';
export {DetailsBreadcrumbs, DetailsPageHeader} from './details/DetailsPageHeader.jsx';
export {DetailsPageSkeleton} from './details/DetailsPageSkeleton.jsx';
export {DetailsSummaryCard} from './details/DetailsSummaryCard.jsx';
export {DetailsGlanceCard, DetailsKpiCard} from './details/DetailsMetricCards.jsx';
export {DetailsSettingsCard, DetailsSettingsEditor, DetailsSettingsFields} from './details/DetailsSettingsCard.jsx';
export {DetailsSettingsEditDrawer} from './details/DetailsSettingsEditDrawer.jsx';
export {DetailsContainedTabs, DetailsEmbeddedTable, DetailsListCard, DetailsSegmentedListCard} from './details/DetailsListCard.jsx';
export {DetailsOverview, DetailsPagePattern, DetailsSections} from './details/DetailsPagePattern.jsx';
export {
    resolveSectionAppearance,
    resolveSectionContentInset,
    resolveSectionProperties,
    sectionAppearanceAttributes,
    sectionContentInsetAttributes,
} from '../containerChrome.js';

export const patternCatalog = Object.freeze({
    dashboard: Object.freeze({
        component: 'SampleDashboard',
        regions: Object.freeze(['period', 'priority', 'metrics', 'charts', 'records', 'followUp', 'signals']),
    }),
    detailsPage: Object.freeze({
        component: 'DetailsPagePattern',
        regions: Object.freeze(['header', 'summary', 'sections', 'notification', 'overview']),
    }),
    listPage: Object.freeze({
        component: 'ListPagePattern',
        regions: Object.freeze(['title', 'period', 'actions', 'table', 'summary']),
    }),
    fullScreen: Object.freeze({
        component: 'FullScreenPattern',
        regions: Object.freeze(['header', 'outline', 'sections', 'footer']),
    }),
    section: Object.freeze({
        component: 'SectionPattern',
        appearances: Object.freeze(['primary', 'quiet']),
        contentInsets: Object.freeze(['flush']),
    }),
});
