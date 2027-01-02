import {getCollectionSignal} from '../store/signals.js';

export const DEFAULT_DASHBOARD_DEMO_VARIANT = 'performance';

export function createDashboardDemoMetadata() {
  return {
    ns: ['demo', 'dashboard'],
    dataSource: {
      perf: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'perf' } },
      weeklyTrend: { selectionMode: 'single', service: { endpoint: 'demo', uri: 'weeklyTrend' } },
      byCountry: { selectionMode: 'single', service: { endpoint: 'demo', uri: 'byCountry' } },
      byState: { selectionMode: 'single', service: { endpoint: 'demo', uri: 'byState' } },
      byCity: { selectionMode: 'single', service: { endpoint: 'demo', uri: 'byCity' } },
      validationFunnel: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'validationFunnel' } },
      audit: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'audit' } },
      detailTrend: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'detailTrend' } },
    },
    actions: {
      import: () => {
        const detailSeries = {
          US: [
            { week: '2026-02-01', series: 'US', spend: 30000 },
            { week: '2026-02-08', series: 'US', spend: 28000 },
            { week: '2026-02-15', series: 'US', spend: 32000 },
          ],
          CA: [
            { week: '2026-02-01', series: 'CA', spend: 8000 },
            { week: '2026-02-08', series: 'CA', spend: 7000 },
            { week: '2026-02-15', series: 'CA', spend: 9000 },
          ],
          GB: [
            { week: '2026-02-01', series: 'GB', spend: 4000 },
            { week: '2026-02-08', series: 'GB', spend: 3500 },
            { week: '2026-02-15', series: 'GB', spend: 4200 },
          ],
        };

        return {
          dashboardDemo: {
            validationFunnel: [
              { feature_label: '1. Required fields', reduction_pct: 14.4 },
              { feature_label: '2. Unique identifiers', reduction_pct: 12.8 },
              { feature_label: '3. Valid dates', reduction_pct: 9.6 },
              { feature_label: '4. Supported file format', reduction_pct: 7.1 },
              { feature_label: '5. Field length limits', reduction_pct: 6.9 },
              { feature_label: '6. Reference data match', reduction_pct: 5.5 },
              { feature_label: '7. Accepted value ranges', reduction_pct: 4.7 },
              { feature_label: '8. Duplicate records', reduction_pct: 2.6 },
            ],
            updateDetailTrend: ({context: handlerContext, item}) => {
              const windowId = handlerContext?.identity?.windowId;
              const country = item?.country || 'US';
              const dataSourceId = `${windowId}DSdetailTrend`;
              getCollectionSignal(dataSourceId).value = detailSeries[country] || detailSeries.US;
              return true;
            },
          },
        };
      },
    },
    view: {
      dataSourceRef: 'perf',
      content: {
        id: 'demoDashboard',
        kind: 'dashboard',
        title: 'Performance Dashboard Demo',
        subtitle: 'Generic Forge dashboard blocks with seeded in-memory data',
        report: {
          enabled: true,
          mode: 'document',
          title: 'Performance and Data Quality Report',
          subtitle: 'Generated from the same dashboard blocks used in the interactive dashboard.',
          include: ['summary', 'charts', 'tables'],
          export: ['html'],
        },
        toolbar: {
          modes: ['dashboard', 'analyze', 'report'],
          items: [
            {
              id: 'resetDashboardFilters',
              label: 'Reset Dashboard',
              icon: 'reset',
              align: 'right',
              on: [
                { event: 'onClick', handler: 'window.resetDashboardState', args: ['demoDashboard'] },
              ],
            },
            {
              id: 'exportDashboard',
              label: 'Download HTML',
              icon: 'download',
              align: 'right',
              on: [
                { event: 'onClick', handler: 'window.exportDashboard', args: ['dashboard-demo.html'] },
              ],
            },
          ],
        },
        layout: {
          kind: 'grid',
          columns: 12,
          gap: '16px',
        },
        containers: [
          {
            id: 'filters',
            kind: 'dashboard.filters',
            title: 'Filters',
            columnSpan: 12,
            items: [
              {
                id: 'dateRange',
                label: 'Date Range',
                field: 'dateRange',
                options: [
                  { label: '30D', value: '30d' },
                  { label: '90D', value: '90d', default: true },
                  { label: 'YTD', value: 'ytd' },
                ],
              },
              {
                id: 'region',
                label: 'Region',
                field: 'region',
                multiple: true,
                options: [
                  { label: 'NA', value: 'NA', default: true },
                  { label: 'EMEA', value: 'EMEA' },
                  { label: 'APAC', value: 'APAC' },
                ],
              },
              {
                id: 'dateRange',
                type: 'dateRange',
                label: 'Date Range',
                field: 'dateRange',
              },
            ],
          },
          {
            id: 'summary',
            kind: 'dashboard.summary',
            title: 'Overview',
            columnSpan: 7,
            dataSourceRef: 'perf',
            metrics: [
              { id: 'spend', label: 'Spend', selector: 'summary.total_spend', format: 'currency' },
              { id: 'recordsProcessed', label: 'Records Processed', selector: 'summary.total_records_processed', format: 'compactNumber' },
              { id: 'errorRate', label: 'Error Rate', selector: 'summary.overall_error_rate_pct', format: 'percent' },
            ],
          },
          {
            id: 'compare',
            kind: 'dashboard.compare',
            title: 'Period Compare',
            columnSpan: 5,
            dataSourceRef: 'perf',
            items: [
              {
                id: 'spendChange',
                label: 'Spend',
                current: 'summary.total_spend',
                previous: 'summary.previous_total_spend',
                format: 'currency',
                deltaFormat: 'currencyDelta',
                deltaLabel: 'vs prior period',
              },
              {
                id: 'errorRateChange',
                label: 'Error Rate',
                current: 'summary.overall_error_rate_pct',
                previous: 'summary.previous_overall_error_rate_pct',
                format: 'percent',
                deltaFormat: 'percentDelta',
                deltaLabel: 'vs prior period',
                positiveIsUp: false,
              },
            ],
          },
          {
            id: 'trend',
            kind: 'dashboard.timeline',
            title: 'Weekly Trend',
            columnSpan: 8,
            dataSourceRef: 'weeklyTrend',
            filterBindings: {
              region: 'region',
            },
            chart: {
              type: 'area',
              width: '100%',
              height: '420px',
              xAxis: { dataKey: 'week', label: 'Week', tickFormat: 'MM/dd' },
              yAxis: { label: 'Spend' },
              cartesianGrid: { strokeDasharray: '3 3' },
              series: {
                nameKey: 'series',
                valueKey: 'spend',
                values: [
                  { label: 'Spend', value: 'spend', name: 'Spend' },
                  { label: 'Records Processed', value: 'records_processed', name: 'Records Processed' },
                ],
                palette: ['#137cbd', '#0f9960', '#d9822b'],
              },
            },
          },
          {
            id: 'stateGeo',
            kind: 'dashboard.geoMap',
            title: 'US State Performance',
            subtitle: 'Select a state tile to see city details',
            columnSpan: 8,
            dataSourceRef: 'byState',
            filterBindings: {
              region: 'region',
            },
            metric: { key: 'spend', label: 'Spend', format: 'currency' },
            geo: {
              shape: 'us-states',
              key: 'stateCode',
              labelKey: 'stateName',
              dimension: 'stateCode',
              aggregate: 'sum',
              color: {
                field: 'status',
                rules: [
                  { value: 'healthy', label: 'Healthy', color: '#1f8f63' },
                  { value: 'watch', label: 'Watch', color: '#d9822b' },
                  { value: 'critical', label: 'Critical', color: '#c23030' },
                ],
              },
            },
            limit: 5,
          },
          {
            id: 'cityTable',
            kind: 'dashboard.table',
            title: 'City Detail',
            subtitle: 'Filtered by selected state when a state tile is selected',
            columnSpan: 4,
            dataSourceRef: 'byCity',
            quickFilter: true,
            density: 'compact',
            selectionBindings: {
              entityKey: 'stateCode',
            },
            columns: [
              { key: 'stateCode', label: 'State' },
              { key: 'office', label: 'Office' },
              { key: 'city', label: 'City', type: 'link', link: { href: 'cityDashboardUrl' } },
              { key: 'spend', label: 'Spend', format: 'currency', align: 'right' },
              { key: 'status', label: 'Status' },
            ],
            formattingRules: [
              { field: 'status', target: 'cell', value: 'healthy', className: 'forge-table-tone-success' },
              { field: 'status', target: 'cell', value: 'watch', className: 'forge-table-tone-warning' },
              { field: 'status', target: 'cell', value: 'critical', className: 'forge-table-tone-danger' },
            ],
            limit: 12,
          },
          {
            id: 'validationFunnel',
            kind: 'dashboard.timeline',
            title: 'Record Validation Funnel',
            columnSpan: 6,
            dataSourceRef: 'validationFunnel',
            chart: {
              type: 'funnel_bar',
              width: '100%',
              height: '360px',
              categoryField: 'feature_label',
              valueField: 'reduction_pct',
              valueLabel: 'Reduction %',
              format: 'percent',
              palette: ['#2f6de1', '#7a46d8', '#db2f7d', '#f55d1f', '#d79619', '#2aa84a', '#24a0c7', '#5a5ce6'],
            },
          },
          {
            id: 'messages',
            kind: 'dashboard.messages',
            title: 'Messages',
            columnSpan: 4,
            dataSourceRef: 'perf',
            items: [
              {
                severity: 'warning',
                title: 'High zero-spend rate',
                body: '${quality.zero_spend_rate}% of rows currently have zero spend.',
                visibleWhen: { selector: 'quality.zero_spend_rate', gt: 40 },
              },
              {
                severity: 'info',
                title: 'US concentration',
                body: 'The US accounts for the largest share of spend in the ${filters.dateRange} window.',
              },
              {
                severity: 'success',
                title: 'Selected Country ${selection.entityKey}',
                body: 'Detail trend is focused on ${selection.entityKey}.',
                visibleWhen: { source: 'selection', field: 'entityKey', notEmpty: true },
              },
              {
                severity: 'info',
                title: 'Active Region Filter',
                body: 'Regions: ${filters.region}.',
                visibleWhen: { source: 'filters', field: 'region', notEmpty: true },
              },
            ],
          },
          {
            id: 'byCountry',
            kind: 'dashboard.dimensions',
            title: 'Spend by Country',
            columnSpan: 6,
            dataSourceRef: 'byCountry',
            filterBindings: {
              region: 'region',
            },
            dimension: { key: 'country', label: 'Country' },
            metric: { key: 'spend', label: 'Spend', format: 'currency' },
            viewModes: ['chart', 'table'],
            limit: 8,
            on: [
              { event: 'onSelect', handler: 'dashboardDemo.updateDetailTrend' },
            ],
          },
          {
            id: 'status',
            kind: 'dashboard.status',
            title: 'Data Health',
            columnSpan: 4,
            dataSourceRef: 'perf',
            checks: [
              {
                id: 'zeroSpend',
                label: 'Zero spend rows',
                selector: 'quality.zero_spend_rate',
                format: 'percent',
                tone: { warningAbove: 25, dangerAbove: 40 },
              },
              {
                id: 'nullCountry',
                label: 'Null country rows',
                selector: 'quality.null_country_rate',
                format: 'percent',
                tone: { warningAbove: 1, dangerAbove: 2 },
              },
            ],
          },
          {
            id: 'kpiTable',
            kind: 'dashboard.kpiTable',
            title: 'Metric Table',
            columnSpan: 8,
            dataSourceRef: 'perf',
            rows: [
              { id: 'spend', label: 'Total Spend', value: 'summary.total_spend', format: 'currency', context: 'Financial', contextTone: 'info' },
              { id: 'recordsProcessed', label: 'Records Processed', value: 'summary.total_records_processed', format: 'compactNumber', context: 'Volume', contextTone: 'success' },
              { id: 'errorRate', label: 'Error Rate', value: 'summary.overall_error_rate_pct', format: 'percent', context: 'Quality', contextTone: 'warning' },
            ],
          },
          {
            id: 'report',
            kind: 'dashboard.report',
            title: 'Report',
            columnSpan: 6,
            sections: [
              {
                id: 'overview',
                title: 'Executive Summary',
                tone: 'info',
                body: [
                  'Total spend is ${summary.total_spend} and the overall error rate is ${summary.overall_error_rate_pct}%.',
                  'Zero-spend rows remain at ${quality.zero_spend_rate}% and should be reviewed before the next reporting cycle.',
                ],
              },
              {
                id: 'action',
                title: 'Recommended Action',
                tone: 'warning',
                body: [
                  'Prioritize cleanup of zero-spend rows and verify country codes for lower-volume offices.',
                ],
              },
              {
                id: 'selectedCountry',
                title: 'Selected Country: ${selection.entityKey}',
                tone: 'success',
                visibleWhen: { source: 'selection', field: 'entityKey', notEmpty: true },
                body: [
                  'The detail trend below is filtered for ${selection.entityKey}.',
                ],
              },
            ],
          },
          {
            id: 'detail',
            kind: 'dashboard.detail',
            title: 'Selected Country Detail',
            columnSpan: 8,
            dashboard: {
              visibleWhen: { source: 'selection', field: 'entityKey', notEmpty: true },
            },
            containers: [
              {
                id: 'detailTrend',
                kind: 'dashboard.timeline',
                title: 'Country Trend',
                dataSourceRef: 'detailTrend',
                chart: {
                  type: 'line',
                  width: '100%',
                  height: '320px',
                  xAxis: { dataKey: 'week', label: 'Week', tickFormat: 'MM/dd' },
                  yAxis: { label: 'Spend' },
                  cartesianGrid: { strokeDasharray: '3 3' },
                  series: {
                    nameKey: 'series',
                    valueKey: 'spend',
                    values: [
                      { label: 'Spend', value: 'spend', name: 'Spend' },
                    ],
                    palette: ['#137cbd'],
                  },
                },
              },
            ],
          },
          {
            id: 'audit',
            kind: 'dashboard.feed',
            title: 'Audit Trail',
            columnSpan: 4,
            dataSourceRef: 'audit',
            filterBindings: {
              region: 'region',
            },
            fields: {
              timestamp: 'timestamp',
              title: 'title',
              body: 'body',
            },
          },
          {
            id: 'spendPie',
            kind: 'dashboard.composition',
            title: 'Spend Distribution',
            columnSpan: 4,
            dataSourceRef: 'byCountry',
            chart: {
              type: 'donut',
              width: '100%',
              height: '340px',
              categoryKey: 'country',
              valueKey: 'spend',
              format: 'currency',
              palette: ['#2367d1', '#16865a', '#b76b00', '#7a4cc2', '#c43c36'],
            },
          },
          {
            id: 'countryTable',
            kind: 'dashboard.table',
            title: 'Country Performance Table',
            columnSpan: 8,
            dataSourceRef: 'byCountry',
            quickFilter: true,
            density: 'compact',
            filterBindings: {
              region: 'region',
            },
            columns: [
              { key: 'country', label: 'Country', type: 'link', link: { href: 'reportUrl' } },
              { key: 'region', label: 'Region' },
              { key: 'spend', label: 'Spend', format: 'currency' },
              { key: 'records_processed', label: 'Records Processed', format: 'compactNumber' },
              { key: 'error_rate_pct', label: 'Error Rate', format: 'percent' },
              { key: 'zero_spend_rate', label: 'Zero Spend', format: 'percent' },
              { key: 'status', label: 'Status' },
            ],
            formattingRules: [
              { field: 'status', target: 'cell', value: 'healthy', className: 'forge-table-tone-success' },
              { field: 'status', target: 'cell', value: 'watch', className: 'forge-table-tone-warning' },
              { field: 'status', target: 'cell', value: 'critical', className: 'forge-table-tone-danger' },
            ],
            rowActions: [
              { id: 'inspect', label: 'Inspect', field: 'country', handler: 'dashboardDemo.updateDetailTrend' },
            ],
            limit: 20,
          },
        ],
      },
    },
  };
}

export function createDashboardDemoSeed() {
  return {
    perf: {
      metrics: {
        summary: {
          total_spend: 123000,
          previous_total_spend: 118000,
          total_records_processed: 5400000,
          overall_error_rate_pct: 2.3,
          previous_overall_error_rate_pct: 2.0,
        },
        quality: {
          zero_spend_rate: 47.2,
          null_country_rate: 1.1,
        },
      },
    },
    weeklyTrend: {
      collection: [
        { week: '2026-02-01', series: 'US', region: 'NA', spend: 30000, records_processed: 1200000 },
        { week: '2026-02-08', series: 'US', region: 'NA', spend: 28000, records_processed: 1180000 },
        { week: '2026-02-15', series: 'US', region: 'NA', spend: 32000, records_processed: 1260000 },
        { week: '2026-02-01', series: 'CA', region: 'NA', spend: 8000, records_processed: 260000 },
        { week: '2026-02-08', series: 'CA', region: 'NA', spend: 7000, records_processed: 240000 },
        { week: '2026-02-15', series: 'CA', region: 'NA', spend: 9000, records_processed: 290000 },
        { week: '2026-02-01', series: 'GB', region: 'EMEA', spend: 4000, records_processed: 170000 },
        { week: '2026-02-08', series: 'GB', region: 'EMEA', spend: 3500, records_processed: 160000 },
        { week: '2026-02-15', series: 'GB', region: 'EMEA', spend: 4200, records_processed: 175000 },
      ],
    },
    byCountry: {
      collection: [
        { country: 'US', region: 'NA', spend: 100000, records_processed: 4200000, error_rate_pct: 2.4, zero_spend_rate: 39.1, status: 'watch', reportUrl: 'https://example.com/demo/reports/country/us' },
        { country: 'CA', region: 'NA', spend: 12000, records_processed: 620000, error_rate_pct: 2.1, zero_spend_rate: 51.0, status: 'critical', reportUrl: 'https://example.com/demo/reports/country/ca' },
        { country: 'GB', region: 'EMEA', spend: 6000, records_processed: 380000, error_rate_pct: 2.0, zero_spend_rate: 33.8, status: 'healthy', reportUrl: 'https://example.com/demo/reports/country/gb' },
        { country: 'AU', region: 'APAC', spend: 3000, records_processed: 190000, error_rate_pct: 1.8, zero_spend_rate: 57.4, status: 'critical', reportUrl: 'https://example.com/demo/reports/country/au' },
        { country: 'DE', region: 'EMEA', spend: 2000, records_processed: 160000, error_rate_pct: 1.9, zero_spend_rate: 28.6, status: 'watch', reportUrl: 'https://example.com/demo/reports/country/de' },
      ],
    },
    byState: {
      collection: [
        { stateCode: 'CA', stateName: 'California', region: 'NA', spend: 44000, records_processed: 1600000, error_rate_pct: 2.7, status: 'critical' },
        { stateCode: 'TX', stateName: 'Texas', region: 'NA', spend: 28000, records_processed: 990000, error_rate_pct: 2.3, status: 'watch' },
        { stateCode: 'NY', stateName: 'New York', region: 'NA', spend: 23000, records_processed: 870000, error_rate_pct: 2.5, status: 'healthy' },
        { stateCode: 'FL', stateName: 'Florida', region: 'NA', spend: 19000, records_processed: 710000, error_rate_pct: 2.2, status: 'watch' },
        { stateCode: 'IL', stateName: 'Illinois', region: 'NA', spend: 14000, records_processed: 530000, error_rate_pct: 2.0, status: 'healthy' },
        { stateCode: 'WA', stateName: 'Washington', region: 'NA', spend: 11000, records_processed: 410000, error_rate_pct: 2.1, status: 'healthy' },
        { stateCode: 'GA', stateName: 'Georgia', region: 'NA', spend: 9000, records_processed: 340000, error_rate_pct: 1.9, status: 'watch' },
      ],
    },
    byCity: {
      collection: [
        { stateCode: 'CA', office: 'Los Angeles', city: 'Los Angeles', cityDashboardUrl: 'https://example.com/demo/city/los-angeles', spend: 18000, records_processed: 620000, status: 'critical' },
        { stateCode: 'CA', office: 'Bay Area Office', city: 'San Francisco', cityDashboardUrl: 'https://example.com/demo/city/san-francisco', spend: 12000, records_processed: 430000, status: 'watch' },
        { stateCode: 'CA', office: 'San Diego', city: 'San Diego', cityDashboardUrl: 'https://example.com/demo/city/san-diego', spend: 7000, records_processed: 245000, status: 'healthy' },
        { stateCode: 'TX', office: 'North Texas Office', city: 'Dallas', cityDashboardUrl: 'https://example.com/demo/city/dallas', spend: 11000, records_processed: 380000, status: 'watch' },
        { stateCode: 'TX', office: 'Houston', city: 'Houston', cityDashboardUrl: 'https://example.com/demo/city/houston', spend: 9000, records_processed: 320000, status: 'watch' },
        { stateCode: 'TX', office: 'Austin', city: 'Austin', cityDashboardUrl: 'https://example.com/demo/city/austin', spend: 5200, records_processed: 180000, status: 'healthy' },
        { stateCode: 'NY', office: 'New York', city: 'New York', cityDashboardUrl: 'https://example.com/demo/city/new-york', spend: 17000, records_processed: 590000, status: 'healthy' },
        { stateCode: 'NY', office: 'Buffalo', city: 'Buffalo', cityDashboardUrl: 'https://example.com/demo/city/buffalo', spend: 2500, records_processed: 85000, status: 'healthy' },
        { stateCode: 'FL', office: 'South Florida Office', city: 'Miami', cityDashboardUrl: 'https://example.com/demo/city/miami', spend: 8200, records_processed: 300000, status: 'watch' },
        { stateCode: 'FL', office: 'Tampa Bay Office', city: 'Tampa', cityDashboardUrl: 'https://example.com/demo/city/tampa', spend: 6100, records_processed: 220000, status: 'watch' },
        { stateCode: 'IL', office: 'Chicago', city: 'Chicago', cityDashboardUrl: 'https://example.com/demo/city/chicago', spend: 11600, records_processed: 420000, status: 'healthy' },
        { stateCode: 'WA', office: 'Puget Sound Office', city: 'Seattle', cityDashboardUrl: 'https://example.com/demo/city/seattle', spend: 9800, records_processed: 350000, status: 'healthy' },
        { stateCode: 'GA', office: 'Atlanta', city: 'Atlanta', cityDashboardUrl: 'https://example.com/demo/city/atlanta', spend: 7600, records_processed: 280000, status: 'watch' },
      ],
    },
    validationFunnel: {
      collection: [
        { feature_label: '1. Required fields', reduction_pct: 14.4 },
        { feature_label: '2. Unique identifiers', reduction_pct: 12.8 },
        { feature_label: '3. Valid dates', reduction_pct: 9.6 },
        { feature_label: '4. Supported file format', reduction_pct: 7.1 },
        { feature_label: '5. Field length limits', reduction_pct: 6.9 },
        { feature_label: '6. Reference data match', reduction_pct: 5.5 },
        { feature_label: '7. Accepted value ranges', reduction_pct: 4.7 },
        { feature_label: '8. Duplicate records', reduction_pct: 2.6 },
      ],
    },
    detailTrend: {
      collection: [
        { week: '2026-02-01', series: 'US', spend: 30000 },
        { week: '2026-02-08', series: 'US', spend: 28000 },
        { week: '2026-02-15', series: 'US', spend: 32000 },
      ],
    },
    audit: {
      collection: [
        { timestamp: '2026-04-07 09:00', region: 'NA', title: 'Loaded metrics', body: 'Summary and quality metrics seeded into the demo context.' },
        { timestamp: '2026-04-07 09:01', region: 'NA', title: 'Loaded trend data', body: 'Weekly trend collection prepared for timeline rendering.' },
        { timestamp: '2026-04-07 09:02', region: 'EMEA', title: 'Loaded dimensions', body: 'Country spend ranking seeded with five countries.' },
      ],
    },
  };
}

export function createOperationsDashboardDemoMetadata() {
  return {
    ns: ['demo', 'dashboard', 'operations'],
    dataSource: {
      ops: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'ops' } },
      incidentTrend: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'incidentTrend' } },
      byService: { selectionMode: 'single', service: { endpoint: 'demo', uri: 'byService' } },
      opsAudit: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'opsAudit' } },
    },
    view: {
      dataSourceRef: 'ops',
      content: {
        id: 'opsDashboard',
        kind: 'dashboard',
        title: 'Operations Dashboard Demo',
        subtitle: 'A second dashboard variant showing service health and incident flow',
        toolbar: {
          items: [
            {
              id: 'resetDashboardState',
              label: 'Reset Dashboard',
              icon: 'reset',
              align: 'right',
              on: [
                { event: 'onClick', handler: 'window.resetDashboardState', args: ['opsDashboard'] },
              ],
            },
            {
              id: 'exportDashboard',
              label: 'Download HTML',
              icon: 'download',
              align: 'right',
              on: [
                { event: 'onClick', handler: 'window.exportDashboard', args: ['operations-dashboard-demo.html'] },
              ],
            },
          ],
        },
        layout: {
          kind: 'grid',
          columns: 12,
          gap: '16px',
        },
        containers: [
          {
            id: 'filters',
            kind: 'dashboard.filters',
            title: 'Filters',
            columnSpan: 12,
            items: [
              {
                id: 'severity',
                label: 'Severity',
                field: 'severity',
                multiple: true,
                options: [
                  { label: 'Critical', value: 'critical', default: true },
                  { label: 'Warning', value: 'warning', default: true },
                  { label: 'Info', value: 'info' },
                ],
              },
            ],
          },
          {
            id: 'summary',
            kind: 'dashboard.summary',
            title: 'Incident Summary',
            columnSpan: 6,
            dataSourceRef: 'ops',
            metrics: [
              { id: 'openIncidents', label: 'Open Incidents', selector: 'summary.open_incidents', format: 'number' },
              { id: 'sev1', label: 'SEV-1', selector: 'summary.sev1_open', format: 'number' },
              { id: 'mttr', label: 'MTTR (min)', selector: 'summary.mttr_minutes', format: 'number' },
            ],
          },
          {
            id: 'compare',
            kind: 'dashboard.compare',
            title: 'Week over Week',
            columnSpan: 6,
            dataSourceRef: 'ops',
            items: [
              {
                id: 'incidentChange',
                label: 'Open Incidents',
                current: 'summary.open_incidents',
                previous: 'summary.previous_open_incidents',
                format: 'number',
                deltaFormat: 'numberDelta',
                deltaLabel: 'vs last week',
                positiveIsUp: false,
              },
            ],
          },
          {
            id: 'trend',
            kind: 'dashboard.timeline',
            title: 'Incident Trend',
            columnSpan: 8,
            dataSourceRef: 'incidentTrend',
            filterBindings: {
              severity: 'severity',
            },
            chart: {
              type: 'bar',
              width: '100%',
              height: '360px',
              xAxis: { dataKey: 'day', label: 'Day', tickFormat: 'MM/dd' },
              yAxis: { label: 'Incidents' },
              cartesianGrid: { strokeDasharray: '3 3' },
              series: {
                nameKey: 'service',
                valueKey: 'count',
                values: [{ label: 'Incidents', value: 'count', name: 'Incidents' }],
                palette: ['#c23030', '#d9822b', '#137cbd'],
              },
            },
          },
          {
            id: 'messages',
            kind: 'dashboard.messages',
            title: 'Operator Notes',
            columnSpan: 4,
            dataSourceRef: 'ops',
            items: [
              {
                severity: 'danger',
                title: 'Critical incidents active',
                body: '${summary.sev1_open} SEV-1 incidents are currently open.',
                visibleWhen: { selector: 'summary.sev1_open', gt: 0 },
              },
              {
                severity: 'info',
                title: 'Severity filter',
                body: 'Active severity filters: ${filters.severity}.',
                visibleWhen: { source: 'filters', field: 'severity', notEmpty: true },
              },
            ],
          },
          {
            id: 'status',
            kind: 'dashboard.status',
            title: 'Service Health',
            columnSpan: 4,
            dataSourceRef: 'ops',
            checks: [
              {
                id: 'availability',
                label: 'Availability',
                selector: 'health.availability_pct',
                format: 'percent',
                tone: { warningBelow: 99.5, dangerBelow: 99.0 },
              },
              {
                id: 'errorRate',
                label: 'Error Rate',
                selector: 'health.error_rate_pct',
                format: 'percent',
                tone: { warningAbove: 1, dangerAbove: 2 },
              },
            ],
          },
          {
            id: 'byService',
            kind: 'dashboard.dimensions',
            title: 'Incidents by Service',
            columnSpan: 8,
            dataSourceRef: 'byService',
            filterBindings: {
              severity: 'severity',
            },
            dimension: { key: 'service', label: 'Service' },
            metric: { key: 'incidents', label: 'Incidents', format: 'number' },
            viewModes: ['chart', 'table'],
            limit: 6,
          },
          {
            id: 'report',
            kind: 'dashboard.report',
            title: 'Operations Report',
            columnSpan: 6,
            sections: [
              {
                id: 'overview',
                title: 'Shift Summary',
                tone: 'info',
                body: [
                  'Open incidents: ${summary.open_incidents}.',
                  'Current MTTR is ${summary.mttr_minutes} minutes.',
                ],
              },
            ],
          },
          {
            id: 'audit',
            kind: 'dashboard.feed',
            title: 'Operations Trail',
            columnSpan: 6,
            dataSourceRef: 'opsAudit',
            filterBindings: {
              severity: 'severity',
            },
            fields: {
              timestamp: 'timestamp',
              title: 'title',
              body: 'body',
            },
          },
        ],
      },
    },
  };
}

export function createOperationsDashboardDemoSeed() {
  return {
    ops: {
      metrics: {
        summary: {
          open_incidents: 7,
          previous_open_incidents: 10,
          sev1_open: 2,
          mttr_minutes: 43,
        },
        health: {
          availability_pct: 99.3,
          error_rate_pct: 1.4,
        },
      },
    },
    incidentTrend: {
      collection: [
        { day: '2026-04-01', service: 'api', severity: 'critical', count: 2 },
        { day: '2026-04-02', service: 'api', severity: 'warning', count: 3 },
        { day: '2026-04-03', service: 'billing', severity: 'warning', count: 2 },
        { day: '2026-04-04', service: 'search', severity: 'info', count: 1 },
      ],
    },
    byService: {
      collection: [
        { service: 'api', severity: 'critical', incidents: 3 },
        { service: 'billing', severity: 'warning', incidents: 2 },
        { service: 'search', severity: 'info', incidents: 1 },
      ],
    },
    opsAudit: {
      collection: [
        { timestamp: '2026-04-07 08:00', severity: 'critical', title: 'SEV-1 opened', body: 'API latency exceeded threshold.' },
        { timestamp: '2026-04-07 08:15', severity: 'warning', title: 'Rollback initiated', body: 'Billing deployment rolled back.' },
        { timestamp: '2026-04-07 08:35', severity: 'info', title: 'Mitigation posted', body: 'Customer comms published to status page.' },
      ],
    },
  };
}

export function createQualityDashboardDemoMetadata() {
  return {
    ns: ['demo', 'dashboard', 'quality'],
    dataSource: {
      quality: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'quality' } },
      nullTrend: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'nullTrend' } },
      byDataset: { selectionMode: 'single', service: { endpoint: 'demo', uri: 'byDataset' } },
      qualityAudit: { selectionMode: 'none', service: { endpoint: 'demo', uri: 'qualityAudit' } },
    },
    view: {
      dataSourceRef: 'quality',
      content: {
        id: 'qualityDashboard',
        kind: 'dashboard',
        title: 'Data Quality Dashboard Demo',
        subtitle: 'A quality-first dashboard variant with checks, summaries, and remediation guidance',
        toolbar: {
          items: [
            {
              id: 'resetDashboardState',
              label: 'Reset Dashboard',
              icon: 'reset',
              align: 'right',
              on: [
                { event: 'onClick', handler: 'window.resetDashboardState', args: ['qualityDashboard'] },
              ],
            },
            {
              id: 'exportDashboard',
              label: 'Download HTML',
              icon: 'download',
              align: 'right',
              on: [
                { event: 'onClick', handler: 'window.exportDashboard', args: ['quality-dashboard-demo.html'] },
              ],
            },
          ],
        },
        layout: {
          kind: 'grid',
          columns: 12,
          gap: '16px',
        },
        containers: [
          {
            id: 'filters',
            kind: 'dashboard.filters',
            title: 'Filters',
            columnSpan: 12,
            items: [
              {
                id: 'domain',
                label: 'Domain',
                field: 'domain',
                multiple: true,
                options: [
                  { label: 'Customer', value: 'customer', default: true },
                  { label: 'Billing', value: 'billing', default: true },
                  { label: 'Identity', value: 'identity' },
                ],
              },
            ],
          },
          {
            id: 'summary',
            kind: 'dashboard.summary',
            title: 'Quality Summary',
            columnSpan: 6,
            dataSourceRef: 'quality',
            metrics: [
              { id: 'rowsChecked', label: 'Rows Checked', selector: 'summary.rows_checked', format: 'compactNumber' },
              { id: 'failedRows', label: 'Failed Rows', selector: 'summary.failed_rows', format: 'compactNumber' },
              { id: 'qualityScore', label: 'Score', selector: 'summary.quality_score_pct', format: 'percent' },
            ],
          },
          {
            id: 'status',
            kind: 'dashboard.status',
            title: 'Quality Checks',
            columnSpan: 6,
            dataSourceRef: 'quality',
            checks: [
              {
                id: 'nullRate',
                label: 'Null Rate',
                selector: 'checks.null_rate_pct',
                format: 'percent',
                tone: { warningAbove: 2, dangerAbove: 5 },
              },
              {
                id: 'dupRate',
                label: 'Duplicate Rate',
                selector: 'checks.duplicate_rate_pct',
                format: 'percent',
                tone: { warningAbove: 1, dangerAbove: 3 },
              },
              {
                id: 'freshness',
                label: 'Freshness Delay (hrs)',
                selector: 'checks.freshness_delay_hours',
                format: 'number',
                tone: { warningAbove: 2, dangerAbove: 6 },
              },
            ],
          },
          {
            id: 'trend',
            kind: 'dashboard.timeline',
            title: 'Null Trend',
            columnSpan: 8,
            dataSourceRef: 'nullTrend',
            filterBindings: {
              domain: 'domain',
            },
            chart: {
              type: 'line',
              width: '100%',
              height: '340px',
              xAxis: { dataKey: 'day', label: 'Day', tickFormat: 'MM/dd' },
              yAxis: { label: 'Null Rate %' },
              cartesianGrid: { strokeDasharray: '3 3' },
              series: {
                nameKey: 'dataset',
                valueKey: 'null_rate_pct',
                values: [{ label: 'Null Rate', value: 'null_rate_pct', name: 'Null Rate' }],
                palette: ['#c23030', '#d9822b', '#137cbd'],
              },
            },
          },
          {
            id: 'messages',
            kind: 'dashboard.messages',
            title: 'Quality Notes',
            columnSpan: 4,
            dataSourceRef: 'quality',
            items: [
              {
                severity: 'warning',
                title: 'Null rate elevated',
                body: 'Current null rate is ${checks.null_rate_pct}%.',
                visibleWhen: { selector: 'checks.null_rate_pct', gt: 2 },
              },
              {
                severity: 'info',
                title: 'Filtered domains',
                body: 'Active domains: ${filters.domain}.',
                visibleWhen: { source: 'filters', field: 'domain', notEmpty: true },
              },
            ],
          },
          {
            id: 'byDataset',
            kind: 'dashboard.dimensions',
            title: 'Issues by Dataset',
            columnSpan: 6,
            dataSourceRef: 'byDataset',
            filterBindings: {
              domain: 'domain',
            },
            dimension: { key: 'dataset', label: 'Dataset' },
            metric: { key: 'issues', label: 'Issues', format: 'number' },
            viewModes: ['chart', 'table'],
            limit: 6,
          },
          {
            id: 'kpiTable',
            kind: 'dashboard.kpiTable',
            title: 'Quality Metrics',
            columnSpan: 6,
            dataSourceRef: 'quality',
            rows: [
              { id: 'passRate', label: 'Pass Rate', value: 'summary.quality_score_pct', format: 'percent', context: 'Score', contextTone: 'success' },
              { id: 'failedRows', label: 'Failed Rows', value: 'summary.failed_rows', format: 'compactNumber', context: 'Volume', contextTone: 'warning' },
              { id: 'delay', label: 'Delay (hrs)', value: 'checks.freshness_delay_hours', format: 'number', context: 'Freshness', contextTone: 'danger' },
            ],
          },
          {
            id: 'report',
            kind: 'dashboard.report',
            title: 'Remediation Report',
            columnSpan: 8,
            sections: [
              {
                id: 'summary',
                title: 'Quality Summary',
                tone: 'info',
                body: [
                  'Quality score is ${summary.quality_score_pct}% across ${summary.rows_checked} checked rows.',
                  'Failed rows currently total ${summary.failed_rows}.',
                ],
              },
              {
                id: 'action',
                title: 'Recommended Action',
                tone: 'warning',
                body: [
                  'Prioritize null remediation in the billing and customer domains before the next downstream sync.',
                ],
              },
            ],
          },
          {
            id: 'audit',
            kind: 'dashboard.feed',
            title: 'Quality Trail',
            columnSpan: 4,
            dataSourceRef: 'qualityAudit',
            filterBindings: {
              domain: 'domain',
            },
            fields: {
              timestamp: 'timestamp',
              title: 'title',
              body: 'body',
            },
          },
        ],
      },
    },
  };
}

export function createQualityDashboardDemoSeed() {
  return {
    quality: {
      metrics: {
        summary: {
          rows_checked: 2800000,
          failed_rows: 126000,
          quality_score_pct: 95.5,
        },
        checks: {
          null_rate_pct: 4.5,
          duplicate_rate_pct: 1.6,
          freshness_delay_hours: 3,
        },
      },
    },
    nullTrend: {
      collection: [
        { day: '2026-04-01', dataset: 'customer_profile', domain: 'customer', null_rate_pct: 2.1 },
        { day: '2026-04-02', dataset: 'customer_profile', domain: 'customer', null_rate_pct: 2.4 },
        { day: '2026-04-03', dataset: 'invoice_fact', domain: 'billing', null_rate_pct: 4.9 },
        { day: '2026-04-04', dataset: 'invoice_fact', domain: 'billing', null_rate_pct: 5.2 },
        { day: '2026-04-05', dataset: 'identity_map', domain: 'identity', null_rate_pct: 1.1 },
      ],
    },
    byDataset: {
      collection: [
        { dataset: 'invoice_fact', domain: 'billing', issues: 68000 },
        { dataset: 'customer_profile', domain: 'customer', issues: 42000 },
        { dataset: 'identity_map', domain: 'identity', issues: 16000 },
      ],
    },
    qualityAudit: {
      collection: [
        { timestamp: '2026-04-07 07:30', domain: 'billing', title: 'Null spike detected', body: 'invoice_fact null rate exceeded 5%.' },
        { timestamp: '2026-04-07 08:05', domain: 'customer', title: 'Validation rerun', body: 'customer_profile checks completed after remediation.' },
        { timestamp: '2026-04-07 08:40', domain: 'identity', title: 'Reference lag', body: 'identity_map freshness delay remains under threshold.' },
      ],
    },
  };
}

const DASHBOARD_DEMO_DEFINITIONS = [
  {
    id: 'performance',
    title: 'Performance Dashboard Demo',
    description: 'Record processing dashboard with geographic drilldowns and export.',
    filename: 'performance-dashboard-demo.html',
    createMetadata: createDashboardDemoMetadata,
    createSeed: createDashboardDemoSeed,
  },
  {
    id: 'operations',
    title: 'Operations Dashboard Demo',
    description: 'Service health and incident dashboard with severity filtering.',
    filename: 'operations-dashboard-demo.html',
    createMetadata: createOperationsDashboardDemoMetadata,
    createSeed: createOperationsDashboardDemoSeed,
  },
  {
    id: 'quality',
    title: 'Data Quality Dashboard Demo',
    description: 'Quality-focused dashboard with checks, distributions, and remediation notes.',
    filename: 'quality-dashboard-demo.html',
    createMetadata: createQualityDashboardDemoMetadata,
    createSeed: createQualityDashboardDemoSeed,
  },
];

export function listDashboardDemoVariants() {
  return DASHBOARD_DEMO_DEFINITIONS.map(({id, title, description, filename}) => ({
    id,
    title,
    description,
    filename,
  }));
}

export function getDashboardDemoDefinition(variant = DEFAULT_DASHBOARD_DEMO_VARIANT) {
  return DASHBOARD_DEMO_DEFINITIONS.find((entry) => entry.id === variant)
    || DASHBOARD_DEMO_DEFINITIONS.find((entry) => entry.id === DEFAULT_DASHBOARD_DEMO_VARIANT);
}

export function createDashboardDemoBundle(variant = DEFAULT_DASHBOARD_DEMO_VARIANT) {
  const definition = getDashboardDemoDefinition(variant);
  return {
    metadata: definition.createMetadata(),
    seed: definition.createSeed(),
  };
}
