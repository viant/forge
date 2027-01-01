import assert from 'node:assert/strict';

import { resolveLinkTarget } from './linkTarget.js';

assert.equal(resolveLinkTarget({linkConfig:{kind:'window',windowKey:'item',closeDialogOnOpen:'items'},value:'View'}).closeDialogOnOpen,'items');
assert.equal(resolveLinkTarget({linkConfig:{kind:'window',windowKey:'item'},value:'View'}).closeDialogOnOpen,undefined);

assert.equal(resolveLinkTarget({linkConfig:{kind:'window',windowKey:'group',revision:'7'},value:'Group'}).revision,'7');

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
  groupId: 456,
  name: 'Record Alpha',
  url: 'https://example.com/records/123',
};

assert.equal(resolveLinkTarget({
  row,
  value: [],
  linkConfig: {kind: 'association', windowKey: 'record', dialogId: 'relatedRecords'},
}), null);

assert.deepEqual(resolveLinkTarget({
  row,
  value: [{id: 123, name: 'Record Alpha'}],
  linkConfig: {
    kind: 'association',
    windowKey: 'record',
    dialogId: 'relatedRecords',
    parameters: {RecordId: {source: 'value', selector: 'id', wrap: 'array'}},
  },
}), {
  kind: 'window',
  text: 'record',
  title: '',
  windowKey: 'record',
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
  parameters: {RecordId: [123]},
});

assert.deepEqual(resolveLinkTarget({
  row,
  value: [{id: 123}, {id: 124}],
  linkConfig: {kind: 'association', windowKey: 'record', dialogId: 'relatedRecords'},
}), {
  kind: 'dialog',
  text: 'relatedRecords',
  title: '',
  dialogId: 'relatedRecords',
  awaitResult: false,
  parameters: {associations: [{id: 123}, {id: 124}], associationIds: [123, 124]},
});

const mixedAssociations = [
  {id: '203'},
  204,
  '205',
  null,
  {alternateId: 206},
  {id: 0},
  {id: -1},
  {id: 1.5},
  {id: 'invalid'},
];
assert.deepEqual(resolveLinkTarget({
  value: mixedAssociations,
  linkConfig: {kind: 'association', dialogId: 'relatedRecords'},
}).parameters, {
  associations: mixedAssociations.filter(entry => entry !== null),
  associationIds: [203, 204, 205],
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
    href: 'https://example.com/records/123',
    text: 'Record Alpha',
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
      windowKey: 'record',
      chipName: 'Record',
      identityParameters: ['RecordId'],
      parameters: {
        RecordId: {source: 'row', selector: 'id', wrap: 'array'},
        GroupId: {source: 'row', selector: 'groupId', wrap: 'array'},
      },
    },
  }).identityParameters,
  ['RecordId'],
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'record',
      chipName: 'Record',
      chipIcon: 'document',
      windowTitleSource: 'row',
      windowTitleTemplate: '{{name}} ({{id}})',
      parameters: {
        RecordId: { source: 'row', selector: 'id', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Record Alpha',
    title: '',
    windowKey: 'record',
    chipName: 'Record',
    chipIcon: 'document',
    windowTitle: 'Record Alpha (123)',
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
      RecordId: [123],
    },
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'record',
      windowTitleSource: 'value',
      parameters: {
        RecordId: { source: 'row', selector: 'id', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Record Alpha',
    title: '',
    windowKey: 'record',
    windowTitle: 'Record Alpha',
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
      RecordId: [123],
    },
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      windowKey: 'record',
      windowTitle: 'Record',
      parameters: {
        RecordId: { source: 'row', selector: 'id', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Record Alpha',
    title: '',
    windowKey: 'record',
    windowTitle: 'Record',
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
      RecordId: [123],
    },
  },
);

assert.deepEqual(
  resolveLinkTarget({
    row,
    value: row.name,
    linkConfig: {
      kind: 'window',
      windowKey: 'record',
      windowTitle: 'Record',
      parameters: {
        RecordId: { source: 'row', selector: 'id', wrap: 'array' },
        GroupId: { source: 'row', selector: 'groupId', wrap: 'array' },
      },
    },
  }),
  {
    kind: 'window',
    text: 'Record Alpha',
    title: '',
    windowKey: 'record',
    windowTitle: 'Record',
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
      RecordId: [123],
      GroupId: [456],
    },
  },
);


const configurable = {kind:'external', kindSelector:'RecordLinkMode', kindSource:'windowForm', baseUrl:'https://source1.example.invalid', baseUrlSelector:'ServiceBaseUrl', hrefTemplate:'/records/details/{{id}}', windowKey:'record', parameters:{RecordId:{source:'row',selector:'id',wrap:'array'}}};
const configContext = values => ({signals:{windowForm:{peek:()=>values}}});
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},value:'Record',context:configContext({})}).href,'https://source1.example.invalid/records/details/42');
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({ServiceBaseUrl:'http://127.0.0.1:4200/service/'})}).href,'http://127.0.0.1:4200/service/records/details/42');
const native = resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({RecordLinkMode:'window'})});
assert.equal(native.kind,'window');assert.deepEqual(native.parameters.RecordId,[42]);
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({ServiceBaseUrl:'not a URL'})}),null);
assert.equal(resolveLinkTarget({linkConfig:configurable,row:{id:42},context:configContext({ServiceBaseUrl:'javascript:bad'})}),null);
console.log('configurable link destination/base URL with external default passed');

// Standalone fields have no table row. Template sources use the same scoped
// values as parameter bindings rather than requiring an application JS builder.
const metricsLink={kind:'external',hrefTemplate:'records/change-log/{{id}}',hrefTemplateSource:'metrics',baseUrl:'https://example.test',text:'View Change Log'};
const metricsContext={signals:{metrics:{peek:()=>({id:42})},windowForm:{peek:()=>({selectedId:84})}}};
assert.equal(resolveLinkTarget({linkConfig:metricsLink,context:metricsContext}).href,'https://example.test/records/change-log/42');
assert.equal(resolveLinkTarget({linkConfig:{...metricsLink,hrefTemplateSource:'windowForm',hrefTemplate:'records/{{selectedId}}'},context:metricsContext}).href,'https://example.test/records/84');
assert.equal(resolveLinkTarget({linkConfig:{...metricsLink,hrefTemplateSource:'value'},value:{id:21}}).href,'https://example.test/records/change-log/21');
assert.equal(resolveLinkTarget({linkConfig:{...metricsLink,hrefTemplateSource:undefined},row:{id:7},context:metricsContext}).href,'https://example.test/records/change-log/7');
