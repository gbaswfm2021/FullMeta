import {loadWidgetTools, widgetActions} from '../runtime/tools.js';

const host='modelEditor';
export const loadTools=()=>loadWidgetTools(host);
export const toolActions=widgetActions(host);
