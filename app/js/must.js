// The red * beside a part the AI needs. readybar.js shows and hides them. Apart from it, so any page can use it.
import { esc } from './app.js';

/** Put this beside a heading or a box. It shows only while that part is on the must list. Several keys: any of them. */
export const star = (...keys) => `<span class="must" data-must="${esc(keys.join(' '))}" title="The AI needs this for your next chapters" hidden><span aria-hidden="true">*</span><span class="sr">needed</span></span>`;
