// 把 vendor/anatomy-kit 的 ES module（iso-kit、lathe、tube）包成一般的 <script>，寫到 js/iso-kit.js。
// 網站要能直接開本機檔案（file://），不能用 ES module，所以每個模組包進自己的函式範圍，
// 對外只放一個 window.ISOKIT = { k, G, T }（k：iso-kit，G：lathe，T：tube）。
// 用法：node tools/bundle-kit.mjs     改了 vendor/anatomy-kit 底下的檔案之後要重跑
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(ROOT, "vendor", "anatomy-kit");
const read = (f) => readFileSync(join(KIT, f), "utf8");

const VARS = { "./iso-kit.mjs": "K_ISO", "./lathe.mjs": "K_LATHE", "./tube.mjs": "K_TUBE" };

function wrap(file, name) {
  let src = read(file);
  const names = [];
  src = src.replace(/^export (async )?(function\*?|const|let|class) ([A-Za-z_$][\w$]*)/gm, (all, a, kind, id) => {
    names.push(id);
    return (a || "") + kind + " " + id;
  });
  if (/^export /m.test(src)) throw new Error(file + "：還有沒處理到的 export");
  src = src.replace(/^import \{([^}]*)\} from "([^"]+)";$/gm, (all, list, from) => {
    if (!VARS[from]) throw new Error(file + "：不認得的 import " + from);
    return "const {" + list + "} = " + VARS[from] + ";";
  });
  src = src.replace(/^import \* as (\w+) from "([^"]+)";$/gm, (all, id, from) => {
    if (!VARS[from]) throw new Error(file + "：不認得的 import " + from);
    return "const " + id + " = " + VARS[from] + ";";
  });
  if (/^import /m.test(src)) throw new Error(file + "：還有沒處理到的 import");
  return "var " + name + " = (function () {\n" + src + "\nreturn { " + names.join(", ") + " };\n})();\n";
}

const license = read("LICENSE").trim().split("\n").map((l) => " * " + l).join("\n");
const out = "/*\n * 由 tools/bundle-kit.mjs 從 vendor/anatomy-kit 產生，不要手改。\n" +
  " * 來源：https://github.com/wheresryan22/anatomy（kit/iso-kit.mjs、lathe.mjs、tube.mjs）\n *\n" + license + "\n */\n" +
  "(function () {\n\"use strict\";\n" +
  wrap("iso-kit.mjs", "K_ISO") + wrap("lathe.mjs", "K_LATHE") + wrap("tube.mjs", "K_TUBE") +
  "var root = typeof window !== \"undefined\" ? window : globalThis;\n" +
  "root.ISOKIT = { k: K_ISO, G: K_LATHE, T: K_TUBE };\n})();\n";
writeFileSync(join(ROOT, "js", "iso-kit.js"), out);
console.log("js/iso-kit.js", (out.length / 1024).toFixed(1), "KB");
