// Renders Talk messages to DOM nodes. Message content is untrusted: nothing
// here goes through innerHTML, and only http(s) links are made clickable.

const INLINE = new RegExp(
  [
    "`(?<code>[^`\\n]{1,2000})`",
    "\\*\\*(?<bold>[^*\\n]{1,2000})\\*\\*",
    "~~(?<strike>[^~\\n]{1,2000})~~",
    "(?<![\\w*])\\*(?<em>[^*\\s][^*\\n]{0,2000})\\*(?![\\w*])",
    "(?<!\\w)_(?<em2>[^_\\s][^_\\n]{0,2000})_(?!\\w)",
    "\\[(?<label>[^\\]\\n]{1,500})\\]\\((?<href>https?:[^\\s)]{1,2000})\\)",
    "(?<url>https?:\\/\\/[^\\s<>\"]{1,2000})",
    "\\{(?<param>[\\w.-]{1,100})\\}",
  ].join("|"),
  "gu",
);
const PLAIN = /(?<url>https?:\/\/[^\s<>"]{1,2000})|\{(?<param>[\w.-]{1,100})\}/gu;

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function link(href, label, className) {
  const url = safeUrl(href);
  if (!url) return document.createTextNode(label);
  const node = element("a", className, label);
  node.href = url;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  node.title = url;
  return node;
}

const own = (params, key) => (params && Object.hasOwn(params, key) ? params[key] : undefined);

function renderParameter(param, room) {
  if (["user", "guest", "email", "federated_user", "call", "user-group", "circle"].includes(param.type)) {
    const self = param.type === "call" || (param.type === "user" && param.id === room?.actorId);
    return element("span", self ? "mention self" : "mention", `@${param.name}`);
  }
  if (param.type === "file") {
    const node = link(param.link, param.name, "file");
    if (param["preview-available"] === "yes" && param.id) {
      const image = element("img", "preview");
      image.alt = param.name;
      image.dataset.preview = param.id;
      if (node.nodeType === Node.ELEMENT_NODE) node.prepend(image);
    }
    return node;
  }
  return param.link ? link(param.link, param.name ?? param.link) : document.createTextNode(param.name ?? "");
}

function inline(parent, text, context) {
  const pattern = context.markdown ? INLINE : PLAIN;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const groups = match.groups;
    let node;
    if (groups.param) {
      const param = own(context.params, groups.param);
      if (!param) continue; // literal braces typed by someone
      node = renderParameter(param, context.room);
    } else if (groups.url) {
      // Leave the punctuation that ends a sentence out of the link.
      const url = groups.url.replace(/[.,;:!?'")\]]+$/u, "");
      parent.append(text.slice(index, match.index), link(url, url));
      index = match.index + url.length;
      continue;
    } else if (groups.code) {
      node = element("code", "", groups.code);
    } else if (groups.label) {
      node = link(groups.href, groups.label);
    } else {
      const [tag, content] = groups.bold
        ? ["strong", groups.bold]
        : groups.strike
          ? ["s", groups.strike]
          : ["em", groups.em ?? groups.em2];
      node = element(tag);
      inline(node, content, context);
    }
    parent.append(text.slice(index, match.index), node);
    index = match.index + match[0].length;
  }
  parent.append(text.slice(index));
}

function lines(parent, text, context) {
  text.split("\n").forEach((line, position, all) => {
    const heading = context.markdown && /^#{1,6}\s+(.*)/.exec(line);
    const quote = context.markdown && /^>\s?(.*)/.exec(line);
    if (heading || quote) {
      const node = element(heading ? "strong" : "blockquote", heading ? "heading" : "");
      inline(node, (heading || quote)[1], context);
      parent.append(node);
      return;
    }
    inline(parent, context.markdown ? line.replace(/^(\s*)[-*+]\s+/, "$1• ") : line, context);
    if (position < all.length - 1) parent.append("\n");
  });
}

export function renderMessage(message, room) {
  const context = {
    params: message.messageParameters,
    markdown: message.markdown === true && !message.systemMessage,
    room,
  };
  const fragment = document.createDocumentFragment();
  if (!context.markdown) {
    lines(fragment, message.message, context);
    return fragment;
  }
  // Odd entries are the content of ``` blocks.
  message.message.split(/```(?:\w{0,20}\n)?/u).forEach((part, position, all) => {
    if (position % 2 && position < all.length - 1) {
      fragment.append(element("pre", "", part.replace(/\n$/, "")));
    } else if (part) {
      lines(fragment, position % 2 ? `\`\`\`${part}` : part.replace(/^\n/, ""), context);
    }
  });
  return fragment;
}

/** One-line text version, for previews, quotes and notifications. */
export function plainText(message) {
  let text = message?.message ?? "";
  if (message?.markdown === true && !message.systemMessage) {
    text = text
      .replace(/```(?:\w{0,20}\n)?/gu, " ")
      .replace(/^(?:#{1,6}|>)\s+/gmu, "")
      .replace(/(\*\*|~~|`)([^*~`\n]{1,2000})\1/gu, "$2");
  }
  return text
    .replace(/\{([\w.-]{1,100})\}/gu, (raw, key) => own(message.messageParameters, key)?.name ?? raw)
    .replace(/\s+/gu, " ")
    .trim();
}
