// Light, dark or system theme. The last choice is kept in this browser so the
// sign-in screen opens in it too; a signed-in user's saved choice wins.
const storageKey = 'taigaya-theme';
const choices = new Set(['system', 'light', 'dark']);
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let current = 'system';

function show() {
  document.documentElement.dataset.theme = current === 'system' ? (systemTheme.matches ? 'dark' : 'light') : current;
}

export function storedTheme() {
  try {
    const value = localStorage.getItem(storageKey);
    return choices.has(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

// Applies a choice and remembers it for the sign-in screen.
export function applyTheme(choice) {
  current = choices.has(choice) ? choice : 'system';
  try {
    localStorage.setItem(storageKey, current);
  } catch {
    // Private windows may block storage; the theme still applies now.
  }
  show();
}

systemTheme.addEventListener('change', show);
current = storedTheme();
show();
