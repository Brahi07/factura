import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { messageFor } from '../core/errors.js';

export function errorScreen(err, retry) {
  return h('main', { class: 'screen no-nav' },
    h('div', { class: 'empty' },
      h('div', { class: 'ic' }, icon(err?.network ? 'wifioff' : 'x', { size: 34 })),
      h('h2', null, 'Oups, un problème est survenu'),
      h('p', null, messageFor(err)),
      h('button', { class: 'btn small', type: 'button', onClick: retry }, 'Réessayer')));
}
