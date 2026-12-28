import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";

const json = async (path) => JSON.parse(await readFile(path, "utf8"));

test("every translation key used exists in every language", async () => {
  const used = new Set();
  for (const folder of ["background", "lib", "options", "popup"]) {
    for (const file of await readdir(folder)) {
      if (!/\.(js|html)$/.test(file)) continue;
      const source = await readFile(`${folder}/${file}`, "utf8");
      for (const [, key] of source.matchAll(/(?:\bt\(|data-i18n(?:-\w+)?=)"(\w+)"/g)) used.add(key);
    }
  }
  assert.ok(used.size > 50);
  const reference = Object.keys(await json("_locales/en/messages.json")).sort();
  for (const key of used) assert.ok(reference.includes(key), `missing: ${key}`);
  for (const locale of await readdir("_locales")) {
    assert.deepEqual(Object.keys(await json(`_locales/${locale}/messages.json`)).sort(), reference, locale);
  }
});

test("manifest.json and package.json declare the same version", async () => {
  assert.equal((await json("manifest.json")).version, (await json("package.json")).version);
});
