export const t = (key, ...substitutions) => browser.i18n.getMessage(key, substitutions.map(String)) || key;

export const locale = browser.i18n.getUILanguage();

/** Fills the elements marked with data-i18n, data-i18n-label or data-i18n-placeholder. */
export function translatePage() {
  document.documentElement.lang = locale;
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-label]")) {
    node.title = t(node.dataset.i18nLabel);
    node.setAttribute("aria-label", node.title);
  }
  for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
    node.placeholder = t(node.dataset.i18nPlaceholder);
    node.setAttribute("aria-label", node.placeholder);
  }
}

const sameDay = (a, b) => a.toDateString() === b.toDateString();
const timeFormat = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

export const formatTime = (seconds) => timeFormat.format(new Date(seconds * 1000));

export const formatFull = (seconds) =>
  new Date(seconds * 1000).toLocaleString(locale, { dateStyle: "full", timeStyle: "short" });

/** "Today", "Yesterday", then the date. */
export function formatDay(seconds) {
  const date = new Date(seconds * 1000);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  let label;
  if (sameDay(date, now)) label = relative.format(0, "day");
  else if (sameDay(date, yesterday)) label = relative.format(-1, "day");
  else {
    const options = { weekday: "long", day: "numeric", month: "long" };
    if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
    label = date.toLocaleDateString(locale, options);
  }
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
}

/** Time for today, short date otherwise: fits the conversation list. */
export function formatShort(seconds) {
  const date = new Date(seconds * 1000);
  return sameDay(date, new Date())
    ? timeFormat.format(date)
    : date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}
