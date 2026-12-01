// Password rules for TaigAYA accounts. Used by the server and the browser.
export const passwordRules = [
  { id: 'length', label: 'More than 8 characters', test: (value) => value.length > 8 },
  { id: 'capital', label: 'At least 1 capital letter', test: (value) => /\p{Lu}/u.test(value) },
  { id: 'number', label: 'At least 1 number', test: (value) => /\d/.test(value) },
];

export const maxPasswordLength = 256;

// Labels of the rules the value breaks. Empty when the password is good.
export function brokenPasswordRules(value) {
  const text = typeof value === 'string' ? value : '';
  const broken = passwordRules.filter((rule) => !rule.test(text)).map((rule) => rule.label);
  if (text.length > maxPasswordLength) broken.push(`At most ${maxPasswordLength} characters`);
  return broken;
}
