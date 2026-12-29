import { t, translatePage } from "../lib/i18n.js";
import { hasHostAccess, isConfigured, loadSettings, normalizeServer, originPattern, saveSettings } from "../lib/settings.js";

const $ = (selector) => document.querySelector(selector);
translatePage();

function notice(text, kind) {
  $("#message").textContent = text ?? "";
  $("#message").className = kind ?? "";
  $("#message").hidden = !text;
}

async function render() {
  const settings = await loadSettings();
  const { login } = await browser.storage.session.get("login");
  const connected = isConfigured(settings);
  $("#waiting").hidden = !login;
  $("#connect").hidden = Boolean(login) || connected;
  $("#connected").hidden = Boolean(login) || !connected;
  if (connected) {
    $("#who").textContent = t("connectedAs", settings.username, settings.url);
    const access = await hasHostAccess(settings.url);
    $("#no-access").hidden = access;
    $("#grant").hidden = access;
  } else if (!$("#url").value) {
    $("#url").value = settings.url;
  }
  $("#notify").checked = settings.notify;
  $("#notifyPreview").checked = settings.notifyPreview;
  $("#notifyPreview").disabled = !settings.notify;
  $("#pollMinutes").value = settings.pollMinutes;
}

$("#url").addEventListener("input", () => {
  $("#insecure").hidden = !/^\s*http:\/\//i.test($("#url").value);
});

$("#connect").addEventListener("submit", async (event) => {
  event.preventDefault();
  notice(null);
  let server;
  try {
    server = normalizeServer($("#url").value);
  } catch {
    return notice(t("errorAddress"), "error");
  }
  $("#url").value = server;
  // Must stay the first asynchronous call: it needs the user's click.
  if (!(await browser.permissions.request({ origins: [originPattern(server)] }))) {
    return notice(t("errorPermission"), "error");
  }
  const result = await browser.runtime.sendMessage({ type: "connect", address: server });
  if (!result?.ok) notice(t(result?.status === 0 ? "errorUnreachable" : "errorNotNextcloud"), "error");
});

$("#cancel").addEventListener("click", () => browser.runtime.sendMessage({ type: "cancelLogin" }));

let serverToGrant = "";
loadSettings().then(({ url }) => (serverToGrant = url));
$("#grant").addEventListener("click", async () => {
  await browser.permissions.request({ origins: [originPattern(serverToGrant)] });
  render();
});

$("#disconnect").addEventListener("click", async () => {
  const result = await browser.runtime.sendMessage({ type: "disconnect" });
  const revoked = result?.ok && result.data.revoked;
  notice(t(revoked ? "disconnected" : "disconnectedNotRevoked"), revoked ? "success" : "error");
});

$("#test").addEventListener("click", async () => {
  await browser.runtime.sendMessage({ type: "testNotification" });
  $("#test-help").hidden = false;
});

for (const id of ["notify", "notifyPreview"]) {
  $(`#${id}`).addEventListener("change", ({ target }) => saveSettings({ [id]: target.checked }));
}
$("#pollMinutes").addEventListener("change", ({ target }) => saveSettings({ pollMinutes: Number(target.value) }));

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.password?.newValue) notice(t("connected"), "success");
  if (area === "session" && changes.loginError?.newValue) notice(t(changes.loginError.newValue), "error");
  if (changes.url) serverToGrant = changes.url.newValue ?? "";
  render();
});
render();
