import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const binaryName = process.platform === "win32"
  ? "scouterbird-native-host.exe"
  : "scouterbird-native-host";
const target = process.env.SCOUTERBIRD_NATIVE_HOST_TARGET;
const args = ["build", "--release", "--manifest-path", "native-host/Cargo.toml"];
if (target) args.push("--target", target);

const build = spawnSync("cargo", args, { cwd: root, stdio: "inherit" });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const targetDir = target
  ? join(root, "native-host", "target", target, "release")
  : join(root, "native-host", "target", "release");
const source = resolve(targetDir, binaryName);
const destination = resolve(root, "src-tauri", "resources", binaryName);
if (!existsSync(source)) throw new Error(`Native host build did not produce ${source}`);
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
console.log(`Staged authenticated browser host: ${destination}`);
