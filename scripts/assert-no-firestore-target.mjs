import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = JSON.parse(readFileSync(join(root, "firebase.json"), "utf8"));

if (cfg.firestore) {
  console.error(
    "Refusing deploy: firebase.json has a firestore target. This repo must not publish Firestore rules unless explicitly granted. Remove that key. See .cursor/rules/no-firestore-rules-deploy.mdc"
  );
  process.exit(1);
}
