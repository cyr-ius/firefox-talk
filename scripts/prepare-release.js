// Gathers what a GitHub release needs in web-ext-artifacts/release: the signed
// XPI and the update manifest read by Firefox (gecko.update_url).
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";

const REPOSITORY = "https://github.com/cyr-ius/firefox-talk";
const ARTIFACTS = "web-ext-artifacts";

const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const { version, browser_specific_settings: { gecko } } = manifest;

const signed = (await readdir(ARTIFACTS)).filter((name) => name.endsWith(`-${version}.xpi`));
if (signed.length !== 1) throw new Error(`Expected one signed XPI for ${version}, found ${signed.length}`);

const xpi = await readFile(`${ARTIFACTS}/${signed[0]}`);
const name = `nextcloud_talk-${version}.xpi`;
const updates = {
  addons: {
    [gecko.id]: {
      updates: [
        {
          version,
          update_link: `${REPOSITORY}/releases/download/${version}/${name}`,
          update_hash: `sha256:${createHash("sha256").update(xpi).digest("hex")}`,
          applications: { gecko: { strict_min_version: gecko.strict_min_version } },
        },
      ],
    },
  },
};

await mkdir(`${ARTIFACTS}/release`, { recursive: true });
await writeFile(`${ARTIFACTS}/release/${name}`, xpi);
await writeFile(`${ARTIFACTS}/release/updates.json`, `${JSON.stringify(updates, null, 2)}\n`);
console.log(`Release files ready for ${version}`);
