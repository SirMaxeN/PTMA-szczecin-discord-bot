const bodies = {
  newMoon: '<circle r="7" fill="#19263c" stroke="#8394ad" stroke-width="1.5"/>',
  fullMoon:
    '<circle r="8" fill="#e1e9f1"/><path d="M-5-3l3-2 2 3-2 2zm6 2 4-2 1 4-3 2zM-5 2l3 1 1 3-3-1z" fill="#a4b7ca"/>',
  moon: '<path d="M3-8A8 8 0 1 0 7 4 7 7 0 0 1 3-8" fill="#e1e9f1"/><circle cx="-4" cy="2" r="1.1" fill="#9eb0c4"/>',
  halfMoon:
    '<circle r="8" fill="#24334d" stroke="#8294ab"/><path d="M0-8A8 8 0 0 0 0 8Z" fill="#e1e9f1"/>',
  mercury:
    '<circle r="7" fill="#a6a8ab"/><circle cx="-3" cy="-2" r="2" fill="#7a7f86"/><circle cx="2" cy="3" r="1.6" fill="#797f87"/><circle cx="3" cy="-3" r="1" fill="#d0d0ce"/>',
  venus:
    '<circle r="8" fill="#eed8ac"/><path d="M-5-4Q0-6 6-2M-8 0Q0-2 8 2M-5 5Q0 3 6 5" fill="none" stroke="#d8ae7a" stroke-width="1.5"/>',
  mars: '<circle r="7" fill="#dc8066"/><path d="m-5-2 3-3 2 1-1 3-3 1zm4 5 4-3 2 2-3 3z" fill="#a84f4c"/><path d="M-3-6Q0-8 3-6" stroke="#f8c5ac" stroke-width="1.6"/>',
  jupiter:
    '<circle r="8" fill="#f3d9ac"/><path d="M-6-4Q0-2 6-4M-8 0Q0 2 8 0M-6 4Q0 6 6 4" fill="none" stroke="#b37c64" stroke-width="1.8"/><ellipse cx="3" cy="3" rx="2.4" ry="1.3" fill="#a95048"/>',
  saturn:
    '<circle r="6" fill="#f0d195"/><path d="M-5-2Q0 0 5-2M-5 2Q0 4 5 2" fill="none" stroke="#b99867"/><ellipse rx="11" ry="3" transform="rotate(-24)" fill="none" stroke="#f6e1aa" stroke-width="1.65"/>',
  galaxy:
    '<path d="M-8 3C-9-5 5-8 7-2 9 4-2 7-4 3-6-1 2-4 4-1 5 1 1 3-1 1" fill="none" stroke="#b9a2ff" stroke-width="1.5" stroke-linecap="round"/><circle r="1.3" fill="#f0dcff"/>',
  camera:
    '<path d="M-9-4h5l2-3h4l2 3h5v10H-9z" fill="none" stroke="#a9efda" stroke-width="1.6" stroke-linejoin="round"/><circle r="3" cy="1" fill="none" stroke="#a9efda" stroke-width="1.5"/>',
};

export function observingIcon(name, x, y) {
  return `<g transform="translate(${x} ${y})" aria-hidden="true">${bodies[name] ?? ''}</g>`;
}
