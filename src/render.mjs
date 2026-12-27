import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'viewer', 'template.html');

export function render(bundle) {
  const json = JSON.stringify(bundle).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const title = bundle.review?.title || bundle.meta.head;
  return fs.readFileSync(TEMPLATE, 'utf8')
    .replace('/*__REVIEW_DATA__*/null', () => json)
    .replace('__TITLE__', () => title.replace(/[<&]/g, ''));
}
