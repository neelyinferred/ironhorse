/**
 * Hand-drawn icons for things emoji don't have, sized and aligned like an emoji (1em, sitting on
 * the text baseline). They are HTML: set with innerHTML, never textContent.
 */
const svg = (body: string, label: string) =>
  `<svg class="ico" viewBox="0 0 24 24" width="1em" height="1em" role="img" aria-label="${label}">${body}</svg>`;

export const ICONS = {
  /** An oil derrick: a tapering timber tower, crown block on top. */
  derrick: svg(
    '<path d="M7.2 22 10.6 4h2.8l3.4 18" fill="none" stroke="#6b4325" stroke-width="1.7" stroke-linejoin="round"/>' +
    '<path d="M10.2 6.5h3.6M9.4 10.5h5.2M8.6 14.5h6.8M7.8 18.5h8.4M10.2 6.5l4.4 4M13.8 6.5l-4.4 4M9.4 10.5l6 4M14.6 10.5l-6 4M8.6 14.5l7.6 4M15.4 14.5l-7.6 4" stroke="#8a5a33" stroke-width="0.9"/>' +
    '<rect x="9.6" y="2.6" width="4.8" height="1.8" rx="0.4" fill="#3a2a1c"/>' +
    '<rect x="4" y="21.2" width="16" height="2" rx="0.5" fill="#4a3a2a"/>',
    'Oil derrick'),
  /** An ore cart: an iron tub heaped with red ore, on two wheels, on a rail. */
  orecart: svg(
    '<circle cx="8" cy="9.4" r="2.3" fill="#a5452b"/><circle cx="12" cy="8.2" r="2.7" fill="#8e3a24"/><circle cx="16" cy="9.4" r="2.3" fill="#b5533a"/>' +
    '<path d="M3.5 10h17l-2.2 8H5.7z" fill="#6d7179" stroke="#383b41" stroke-width="1.2" stroke-linejoin="round"/>' +
    '<path d="M5 13h14" stroke="#4a4d54" stroke-width="0.9"/>' +
    '<circle cx="8.2" cy="19.4" r="2" fill="#26262a"/><circle cx="15.8" cy="19.4" r="2" fill="#26262a"/>' +
    '<circle cx="8.2" cy="19.4" r="0.7" fill="#8b8f96"/><circle cx="15.8" cy="19.4" r="0.7" fill="#8b8f96"/>' +
    '<rect x="2" y="21.6" width="20" height="1.4" rx="0.5" fill="#6b4a30"/>',
    'Ore cart'),
  /** A hopper: a pale grey open car on twin sloping bays, heaped half with coal and half with red ore. */
  hopper: svg(
    '<path d="M3.5 9.6c1.5-2.6 3.7-3.8 6-3.8 1.4 0 2.3.5 2.5 1V10H3.5z" fill="#17171a"/>' +
    '<path d="M12 10V6.8c.4-.6 1.3-1 2.6-1 2.4 0 4.5 1.2 5.9 3.8V10z" fill="#9a3f27"/>' +
    '<circle cx="15.2" cy="7.4" r="0.8" fill="#c0603f"/><circle cx="7.4" cy="7.6" r="0.6" fill="#45454c"/>' +
    '<path d="M2.6 9.6h18.8v5.2l-3.3 3.4H5.9L2.6 14.8z" fill="#b3b0a6" stroke="#6f6c64" stroke-width="1.1" stroke-linejoin="round"/>' +
    '<path d="M6.5 10v6.5M10.2 10v8M13.8 10v8M17.5 10v6.5" stroke="#8f8b82" stroke-width="1"/>' +
    '<path d="M10.2 18.2 12 21l1.8-2.8" fill="#6f6c64"/>' +
    '<circle cx="5.4" cy="20" r="1.8" fill="#26262a"/><circle cx="18.6" cy="20" r="1.8" fill="#26262a"/>' +
    '<rect x="1.5" y="21.8" width="21" height="1.3" rx="0.5" fill="#6b4a30"/>',
    'Hopper'),
  /** A gondola: a long, low, steel-grey open car (as on the line), with logs and a steel rail sticking out of it, ready for anything. */
  gondola: svg(
    '<rect x="4" y="8.6" width="15" height="2.4" rx="1.2" fill="#8a5a33" transform="rotate(-6 11 10)"/>' +
    '<circle cx="4.4" cy="10.4" r="1.2" fill="#c49a6c" transform="rotate(-6 11 10)"/>' +
    '<rect x="6" y="10.8" width="14" height="2.2" rx="1.1" fill="#9b6a3e"/><circle cx="6.3" cy="11.9" r="1.1" fill="#d0a878"/>' +
    '<path d="M9 9.8 23 6.2l.4 1.3L9.4 11.1z" fill="#b9c0c7" stroke="#6a7178" stroke-width="0.6"/>' +
    '<rect x="1.5" y="12.6" width="21" height="5.4" rx="0.6" fill="#4a4f55" stroke="#2a2d31" stroke-width="1"/>' +
    '<path d="M5.5 12.8v5M9.5 12.8v5M14.5 12.8v5M18.5 12.8v5" stroke="#383c41" stroke-width="0.9"/>' +
    '<circle cx="5.4" cy="19.8" r="1.8" fill="#26262a"/><circle cx="18.6" cy="19.8" r="1.8" fill="#26262a"/>' +
    '<rect x="1.5" y="21.6" width="21" height="1.3" rx="0.5" fill="#6b4a30"/>',
    'Gondola'),
};
