import {evaluatePlainVisibleWhen,trackVisibleWhen} from '../../visibleWhen.js';

function metricsOnly(rule) {
    if (!rule) return false;
    if (rule.not) return metricsOnly(rule.not);
    const children = rule.all ?? rule.any;
    if (Array.isArray(children)) return children.length > 0 && children.every(metricsOnly);
    return String(rule.source).toLowerCase() === 'metrics';
}

// A per-row rule cannot decide whether the entire column belongs in the
// header. Only lift complete metric conditions, including nested predicates.
export function metricColumnRules(columns) {
    const rules = [];
    for (const {id, visibleWhen, hiddenWhen} of columns) {
        const show = metricsOnly(visibleWhen) ? visibleWhen : undefined;
        const hide = metricsOnly(hiddenWhen) ? hiddenWhen : undefined;
        if (show || hide) rules.push({id, visibleWhen: show, hiddenWhen: hide});
    }
    return rules;
}

export function tableCellPolicy(column, row, context) {
 for(const condition of [column.visibleWhen,column.hiddenWhen,column.disabledWhen,column.readOnlyWhen])trackVisibleWhen(condition,context);
 return {
  visible:(!column.visibleWhen||evaluatePlainVisibleWhen(column.visibleWhen,context,row))&&(!column.hiddenWhen||!evaluatePlainVisibleWhen(column.hiddenWhen,context,row)),
  disabled:Boolean(column.disabledWhen&&evaluatePlainVisibleWhen(column.disabledWhen,context,row)),
  readOnly:Boolean(column.readOnlyWhen&&evaluatePlainVisibleWhen(column.readOnlyWhen,context,row)),
 };
}
