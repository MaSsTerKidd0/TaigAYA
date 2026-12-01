// DOM helpers used by every feature.
export const $ = (id) => document.getElementById(id);

export function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Shows `text` in `element`, or hides it when empty.
export function message(element, text) {
  element.textContent = text;
  element.hidden = !text;
}
