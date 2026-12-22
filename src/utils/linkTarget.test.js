import assert from 'node:assert/strict';

import { resolveLinkTarget } from './linkTarget.js';

assert.equal(resolveLinkTarget({linkConfig:{kind:'window',windowKey:'item',closeDialogOnOpen:'items'},value:'View'}).closeDialogOnOpen,'items');
assert.equal(resolveLinkTarget({linkConfig:{kind:'window',windowKey:'item'},value:'View'}).closeDialogOnOpen,undefined);

assert.equal(resolveLinkTarget({linkConfig:{kind:'window',windowKey:'campaign',revision:'7'},value:'Campaign'}).revision,'7');

assert.deepEqual(resolveLinkTarget({
  row: {recordId: 42},
  value: 'Record 42',
  linkConfig: {hrefTemplate: 'https://example.test/records/{{recordId}}', text: 'Open record'},
}), {
  kind: 'external',
  href: 'https://example.test/records/42',
  text: 'Open record',
  target: '_blank',
  rel: 'noopener noreferrer',
  title: '',
});

const row = {
  id: 123,
  campaignId: 456,
  name: 'Order Alpha',
  url: 'https://example.com/orders/123',
};

assert.equal(resolveLinkTarget({
  row,
  value: [],
  linkConfig: {kind: 'association', windowKey: 'order', dialogId: 'associatedOrders'},
}), null);

assert.deepEqual(resolveLinkTarget({
  row,
  value: [{id: 123, name: 'Order Alpha'}],
  linkConfig: {
    kind: 'association',
    windowKey: 'order',
    dialogId: 'associatedOrders',
    parameters: {AdOrderId: {source: 'value', selector: 'id', wrap: 'array'}},
  },
}), {
  kind: 'window',
  text: 'order',
  title: '',
  windowKey: 'order',
  windowTitle: '',
  inTab: true,
  newInstance: false,
  autoIndexTitle: false,
  awaitResult: false,
  modal: false,
  size: undefined,
  width: undefined,
  height: undefined,
  footer: undefined,
  parameters: {AdOrderId: [123]},
});

assert.deepEqual(resolveLinkTarget({
  row,
  value: [{id: 123}, {id: 124}],
  linkConfig: {kind: 'association', windowKey: 'order', dialogId: 'associatedOrders'},
}), {
  kind: 'dialog',
  text: 'associatedOrders',
  title: '',
  dialogId: 'associatedOrders',
  awaitResult: false,
  parameters: {associations: [{id: 123}, {id: 124}], associationIds: [123, 124]},
});

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      href: 'url',
      label: 'name',
    },
  }),
  {
    kind: 'external',
    href: 'https://example.com/orders/123',
    text: 'Order Alpha',
    target: '_blank',
    rel: 'noopener noreferrer',
    title: '',
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'order',
      chipName: 'Order',
      identityParameters: ['AdOrderId'],
      parameters: {
        AdOrderId: {source: 'row', selector: 'id', wrap: 'array'},
        CampaignId: {source: 'row', selector: 'campaignId', wrap: 'array'},
      },
    },
  }).identityParameters,
  ['AdOrderId'],
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'order',
      chipName: 'Order',
      chipIcon: 'document',
      windowTitleSource: 'row',
      windowTitleTemplate: '{{name}} ({{id}})',
      parameters: {
        AdOrderId: { source: 'row', selector: 'id', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Order Alpha',
    title: '',
    windowKey: 'order',
    chipName: 'Order',
    chipIcon: 'document',
    windowTitle: 'Order Alpha (123)',
    inTab: true,
    newInstance: false,
    autoIndexTitle: false,
    awaitResult: false,
    modal: false,
    size: undefined,
    width: undefined,
    height: undefined,
    footer: undefined,
    parameters: {
      AdOrderId: [123],
    },
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'order',
      windowTitleSource: 'value',
      parameters: {
        AdOrderId: { source: 'row', selector: 'id', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Order Alpha',
    title: '',
    windowKey: 'order',
    windowTitle: 'Order Alpha',
    inTab: true,
    newInstance: false,
    autoIndexTitle: false,
    awaitResult: false,
    modal: false,
    size: undefined,
    width: undefined,
    height: undefined,
    footer: undefined,
    parameters: {
      AdOrderId: [123],
    },
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      windowKey: 'order',
      windowTitle: 'Order',
      parameters: {
        AdOrderId: { source: 'row', selector: 'id', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Order Alpha',
    title: '',
    windowKey: 'order',
    windowTitle: 'Order',
    inTab: true,
    newInstance: false,
    autoIndexTitle: false,
    awaitResult: false,
    modal: false,
    size: undefined,
    width: undefined,
    height: undefined,
    footer: undefined,
    parameters: {
      AdOrderId: [123],
    },
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'order',
      windowTitle: 'Order',
      parameters: {
        AdOrderId: { source: 'row', selector: 'id', wrap: 'array' },
        CampaignId: { source: 'row', selector: 'campaignId', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Order Alpha',
    title: '',
    windowKey: 'order',
    windowTitle: 'Order',
    inTab: true,
    newInstance: false,
    autoIndexTitle: false,
    awaitResult: false,
    modal: false,
    size: undefined,
    width: undefined,
    height: undefined,
    footer: undefined,
    parameters: {
      AdOrderId: [123],
      CampaignId: [456],
    },
  },
);


const configurable = {kind:'external', kindSelector:'CreativeLinkMode', kindSource:'windowForm', baseUrl:'https://source1.example.invalid', baseUrlSelector:'DspBaseUrl', hrefTemplate:'/campaigns/creative-details/{{id}}', windowKey:'creative', parameters:{CreativeId:{source:'row',selector:'id',wrap:'array'}}};
const configContext = values => ({signals:{windowForm:{peek:()=>values}}});
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},value:'Creative',context:configContext({})}).href,'https://source1.example.invalid/campaigns/creative-details/42');
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({DspBaseUrl:'http://127.0.0.1:4200/dsp/'})}).href,'http://127.0.0.1:4200/dsp/campaigns/creative-details/42');
const native = resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({CreativeLinkMode:'window'})});
assert.equal(native.kind,'window');assert.deepEqual(native.parameters.CreativeId,[42]);
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({DspBaseUrl:'not a URL'})}),null);
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({DspBaseUrl:'javascript:bad'})}),null);
console.log('configurable link destination/base URL with external default passed');

// Standalone fields have no table row. Template sources use the same scoped
// values as parameter bindings rather than requiring an application JS builder.
const metricsLink={kind:'external',hrefTemplate:'campaigns/campaign-change-log/{{id}}',hrefTemplateSource:'metrics',baseUrl:'https://example.test',text:'View Change Log'};
const metricsContext={signals:{metrics:{peek:()=>({id:42})},windowForm:{peek:()=>({selectedId:84})}}};
assert.equal(resolveLinkTarget({linkConfig:metricsLink,context:metricsContext}).href,'https://example.test/campaigns/campaign-change-log/42');
assert.equal(resolveLinkTarget({linkConfig:{...metricsLink,hrefTemplateSource:'windowForm',hrefTemplate:'campaigns/{{selectedId}}'},context:metricsContext}).href,'https://example.test/campaigns/84');
assert.equal(resolveLinkTarget({linkConfig:{...metricsLink,hrefTemplateSource:'value'},value:{id:21}}).href,'https://example.test/campaigns/campaign-change-log/21');
assert.equal(resolveLinkTarget({linkConfig:{...metricsLink,hrefTemplateSource:undefined},row:{id:7},context:metricsContext}).href,'https://example.test/campaigns/campaign-change-log/7');
