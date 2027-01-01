export const RICH_TEXT_TAGS = ["p", "div", "br", "b", "strong", "i", "em", "u", "s", "span", "mark", "ol", "ul", "li", "sub", "sup", "font"];

export const RICH_TEXT_ATTRS = ["style", "start"];

export const RICH_TEXT_STYLES = ["text-align", "background-color", "font-weight", "font-style", "text-decoration", "text-decoration-line"];

const STYLES = new Set(RICH_TEXT_STYLES);
const DANGEROUS_VALUE = /url\(|expression|javascript:/i;

export function isAllowedStyleRule(prop: string, value: string): boolean {
  const name = prop.trim().toLowerCase();
  return Boolean(name) && STYLES.has(name) && !DANGEROUS_VALUE.test(value);
}

export function allowedStyleRules(style: string): [string, string][] {
  const rules: [string, string][] = [];
  for (const rule of style.split(";")) {
    const colon = rule.indexOf(":");
    if (colon < 0) continue;
    const prop = rule.slice(0, colon).trim().toLowerCase();
    const value = rule.slice(colon + 1).trim();
    if (value && isAllowedStyleRule(prop, value)) rules.push([prop, value]);
  }
  return rules;
}

export function cleanStyleAttribute(style: string): string {
  return allowedStyleRules(style)
    .map(([prop, value]) => `${prop}: ${value}`)
    .join("; ");
}

export const isAllowedListStart = (value: string): boolean => /^\d{1,5}$/.test(value);
