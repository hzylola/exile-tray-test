import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFlavor } from "./flavor.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const flavor = loadFlavor(root);

const extra = flavor.id === "test"
  ? `extraMetadata:
  name: ${flavor.packageName}
  productName: ${flavor.productName}
  author: ${flavor.productName}
`
  : "";

const yml = `appId: ${flavor.appId}
productName: ${flavor.productName}
copyright: ${flavor.copyright}
${extra}directories:
  output: release
files:
  - dist/**/*
  - package.json
  - flavor.json
  - flavors/${flavor.id}.json
asar: false
publish:
  provider: github
  owner: ${flavor.owner}
  repo: ${flavor.repo}
  releaseType: release
win:
  executableName: ${flavor.executableName}
  target:
    - target: nsis
      arch: [x64]
    - target: portable
      arch: [x64]
    - target: zip
      arch: [x64]
  artifactName: ${flavor.artifactPrefix}-\${version}-\${os}-\${arch}.\${ext}
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  shortcutName: ${flavor.shortcutName}
portable:
  artifactName: ${flavor.artifactPrefix}-\${version}-portable.exe
`;

writeFileSync(join(root, "electron-builder.yml"), yml, "utf8");
console.log(`Packaging flavor ${flavor.id}: ${flavor.productName}`);
