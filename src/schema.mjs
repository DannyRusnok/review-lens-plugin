const str = { type: 'string' };
const strArr = { type: 'array', items: str };

const LAYER_KINDS = ['ui', 'client-state', 'api', 'auth', 'domain', 'infra', 'data', 'config', 'tests', 'docs', 'other'];
const CHANGE = ['added', 'modified', 'deleted', 'unchanged'];
const RISK = ['low', 'medium', 'high'];

export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'tldr', 'layers', 'components', 'members', 'edges', 'flows', 'decisions', 'questions', 'watchlist'],
  properties: {
    title: str,
    tldr: str,
    layers: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'label', 'kind', 'order'],
        properties: { id: str, label: str, kind: { enum: LAYER_KINDS }, order: { type: 'integer' } },
      },
    },
    components: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'layer', 'label', 'file', 'kind', 'change', 'summary', 'hunks'],
        properties: {
          id: str, layer: str, label: str, file: str,
          kind: { enum: ['class', 'component', 'module', 'function', 'config', 'test', 'storage', 'external'] },
          change: { enum: CHANGE }, summary: str, hunks: strArr,
        },
      },
    },
    members: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'component', 'label', 'change', 'summary', 'hunks'],
        properties: { id: str, component: str, label: str, change: { enum: CHANGE }, summary: str, hunks: strArr },
      },
    },
    edges: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['from', 'to', 'kind', 'label', 'isNew'],
        properties: {
          from: str, to: str, label: str, isNew: { type: 'boolean' },
          kind: { enum: ['calls', 'renders', 'http', 'reads', 'writes', 'registers', 'configures', 'tests', 'emits'] },
        },
      },
    },
    flows: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'title', 'trigger', 'steps'],
        properties: {
          id: str, title: str, trigger: str,
          steps: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['from', 'to', 'action', 'detail', 'hunks'],
              properties: { from: str, to: str, action: str, detail: str, hunks: strArr },
            },
          },
        },
      },
    },
    decisions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'title', 'category', 'statement', 'rationale', 'consequence', 'risk', 'nodes', 'hunks'],
        properties: {
          id: str, title: str,
          category: { enum: ['security', 'data', 'lifecycle', 'config', 'api-contract', 'ux', 'performance', 'compat', 'testing', 'other'] },
          statement: str, rationale: str, consequence: str, risk: { enum: RISK }, nodes: strArr, hunks: strArr,
        },
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'asker', 'question', 'answer', 'decision', 'hunks'],
        properties: {
          id: str, asker: { enum: ['team-lead', 'security', 'qa', 'product', 'ops'] },
          question: str, answer: str, decision: str, hunks: strArr,
        },
      },
    },
    watchlist: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['title', 'detail', 'severity', 'hunks'],
        properties: { title: str, detail: str, severity: { enum: RISK }, hunks: strArr },
      },
    },
  },
};
