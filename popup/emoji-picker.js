import { EMOJIS } from "../lib/emoji-data.js";
import { t } from "../lib/i18n.js";

const TABS = {
  recent: "🕘", people: "😀", nature: "🐱", food: "☕", activities: "⚽",
  travel: "🚗", objects: "💡", symbols: "❤️", flags: "🏁",
};
const FREQUENT = ["👍", "❤️", "😂", "🎉", "😮", "😢", "🙏", "👀", "✅", "🔥", "👏", "😉"];
const RECENT_MAX = 32;

export class EmojiPicker {
  #root;
  #search;
  #tabs;
  #grid;
  #pick;

  /** @param {HTMLElement} root element with the `popover` attribute */
  constructor(root) {
    this.#root = root;
    this.#search = document.createElement("input");
    this.#search.type = "search";
    this.#search.placeholder = t("searchEmoji");
    this.#search.setAttribute("aria-label", this.#search.placeholder);
    this.#search.addEventListener("input", () => this.#filter());
    this.#search.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault(); // the focus moves: the message would get a line break
      this.#grid.querySelector("button")?.click();
    });
    this.#tabs = document.createElement("div");
    this.#tabs.className = "tabs";
    for (const [name, symbol] of Object.entries(TABS)) {
      const tab = document.createElement("button");
      tab.textContent = symbol;
      tab.dataset.name = name;
      tab.title = t(`emoji_${name}`);
      tab.setAttribute("aria-label", tab.title);
      tab.addEventListener("click", () => {
        this.#search.value = "";
        this.#show(name);
      });
      this.#tabs.append(tab);
    }
    this.#grid = document.createElement("div");
    this.#grid.className = "grid";
    this.#grid.addEventListener("click", ({ target }) => {
      const emoji = target.closest("button")?.textContent;
      if (!emoji) return;
      this.#remember(emoji);
      this.#root.hidePopover();
      this.#pick(emoji);
    });
    root.append(this.#search, this.#tabs, this.#grid);
  }

  /** Opens the picker; `pick` receives the chosen emoji. */
  open(pick) {
    this.#pick = pick;
    this.#search.value = "";
    this.#show("recent");
    this.#root.showPopover();
    this.#search.focus();
  }

  async #recent() {
    const { recentEmojis = [] } = await browser.storage.local.get("recentEmojis");
    return [...new Set([...recentEmojis, ...FREQUENT])].slice(0, RECENT_MAX);
  }

  async #remember(emoji) {
    const recent = await this.#recent();
    browser.storage.local.set({ recentEmojis: [...new Set([emoji, ...recent])].slice(0, RECENT_MAX) });
  }

  async #show(name) {
    for (const tab of this.#tabs.children) tab.setAttribute("aria-pressed", tab.dataset.name === name);
    this.#fill(name === "recent" ? (await this.#recent()).map((emoji) => [emoji, ""]) : EMOJIS[name]);
  }

  #filter() {
    const query = this.#search.value.trim().toLowerCase();
    if (!query) return void this.#show("recent");
    for (const tab of this.#tabs.children) tab.setAttribute("aria-pressed", "false");
    this.#fill(Object.values(EMOJIS).flat().filter(([, names]) => names.includes(query)).slice(0, 120));
  }

  #fill(entries) {
    const nodes = entries.map(([emoji, names]) => {
      const button = document.createElement("button");
      button.textContent = emoji;
      if (names) button.title = names;
      return button;
    });
    if (!nodes.length) {
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = t("noResult");
      nodes.push(hint);
    }
    this.#grid.replaceChildren(...nodes);
    this.#grid.scrollTop = 0;
  }
}
