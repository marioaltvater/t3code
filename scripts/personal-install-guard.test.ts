// oxlint-disable effecttsgo/node-builtin-import -- The standalone AppImage identity guard runs synchronously in Node.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeEvents from "node:events";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { it } from "vite-plus/test";
import { requireUpgrade } from "./personal-install-guard.ts";

it("accepts only releases containing the installed commit", () => {
  const repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-install-history-"));
  try {
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    git("init", "--initial-branch=main");
    const commit = (message: string) => {
      git(
        "-c",
        "user.name=Install Guard Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-m",
        message,
      );
      return git("rev-parse", "HEAD");
    };
    const base = commit("base");
    const installed = commit("controller work");
    const cumulative = commit("sidebar work");
    git("checkout", "--detach", base);
    const unrelated = commit("sidebar without controller");

    NodeAssert.doesNotThrow(() => requireUpgrade(repo, null, installed));
    NodeAssert.doesNotThrow(() => requireUpgrade(repo, installed, installed));
    NodeAssert.doesNotThrow(() => requireUpgrade(repo, installed, cumulative));
    NodeAssert.doesNotThrow(() =>
      requireUpgrade(repo, installed.slice(0, 12), cumulative.slice(0, 12)),
    );
    NodeAssert.throws(
      () => requireUpgrade(repo, installed, base),
      /Refusing to drop installed work/,
    );
    NodeAssert.throws(
      () => requireUpgrade(repo, installed, unrelated),
      /Refusing to drop installed work/,
    );
    NodeAssert.throws(() => requireUpgrade(repo, installed, "f".repeat(40)));
  } finally {
    NodeFS.rmSync(repo, { recursive: true, force: true });
  }
});

it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "persists the opt-in launcher and forwards cold and warm links through it",
  async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-personal-launcher-"));
    try {
      const repo = NodeURL.fileURLToPath(new URL("..", import.meta.url));
      const fixtureScripts = NodePath.join(root, "scripts");
      NodeFS.mkdirSync(fixtureScripts);
      for (const component of ["apps", "assets"]) {
        NodeFS.symlinkSync(NodePath.join(repo, component), NodePath.join(root, component));
      }
      const installer = NodePath.join(fixtureScripts, "install-personal-linux.sh");
      NodeFS.copyFileSync(NodePath.join(repo, "scripts", "install-personal-linux.sh"), installer);
      NodeFS.writeFileSync(
        NodePath.join(fixtureScripts, "personal-install-guard.ts"),
        'if (process.env.FIXTURE_GUARD_REFUSES === "1") process.exitCode = 1;\n',
      );

      const home = NodePath.join(root, "alice's home");
      const data = NodePath.join(home, ".local", "share");
      const env = {
        ...process.env,
        HOME: home,
        XDG_CONFIG_HOME: NodePath.join(home, ".config"),
        XDG_DATA_HOME: data,
        T3CODE_OPENCODEX_USAGE: undefined,
        T3CODE_DESKTOP_LAUNCHER_PATH: undefined,
        APPIMAGE_EXTRACT_AND_RUN: undefined,
        APPDIR: undefined,
        TMPDIR: undefined,
      };
      const artifact = NodePath.join(root, "fixture.AppImage");
      const installedImage = NodePath.join(home, "Applications", "T3-Code-Personal.AppImage");
      const entry = NodePath.join(data, "applications", "t3-code-personal.desktop");
      const launcherDir = NodePath.join(data, "com.marioaltvater.T3Code");
      const launcher = NodePath.join(launcherDir, "launch-personal");
      const helper = NodePath.join(launcherDir, "open-url");
      const appScript = [
        "#!/bin/sh",
        'printf "%s\\n" "${T3CODE_OPENCODEX_USAGE:-off}" "${T3CODE_DESKTOP_LAUNCHER_PATH:-}"',
        'printf "%s\\n" "${APPIMAGE_EXTRACT_AND_RUN:-}" "${TMPDIR:-}" "${APPDIR:-}" "$@"',
        'if [ -n "${APPIMAGE_EXTRACT_AND_RUN:-}" ]; then stat -c "%a" "$TMPDIR"; fi',
        "",
      ].join("\n");
      NodeFS.writeFileSync(artifact, appScript);
      const install = (optIn: boolean, refuse = false) =>
        NodeChildProcess.spawnSync("bash", [installer, artifact], {
          env: {
            ...env,
            T3CODE_OPENCODEX_USAGE: optIn ? "true" : undefined,
            FIXTURE_GUARD_REFUSES: refuse ? "1" : undefined,
          },
          encoding: "utf8",
        });
      const launch = (executable: string, ...args: string[]) =>
        NodeChildProcess.execFileSync("setpriv", ["--no-new-privs", executable, ...args], {
          env,
          encoding: "utf8",
        })
          .trimEnd()
          .split("\n");

      const initialInstall = install(false);
      NodeAssert.equal(initialInstall.status, 0, initialInstall.stderr);
      NodeAssert.match(NodeFS.readFileSync(entry, "utf8"), /Exec=.*T3-Code-Personal\.AppImage" %U/);
      NodeAssert.equal(NodeFS.existsSync(launcher), false);
      NodeAssert.equal(launch(installedImage)[0], "off");

      const profile = NodePath.join(home, ".config", "t3code-personal", "Local Storage", "leveldb");
      NodeFS.mkdirSync(profile, { recursive: true });
      const existing = NodePath.join(profile, "000001.ldb");
      const contents = Buffer.from("_t3code-personal://app\0t3code:pinned-browser-pages:v1");
      NodeFS.writeFileSync(existing, contents);
      const before = NodeFS.readFileSync(entry, "utf8");
      NodeFS.appendFileSync(artifact, "# replacement image\n");
      const refusedInstall = install(true, true);
      NodeAssert.equal(refusedInstall.status, 1);
      NodeAssert.equal(NodeFS.readFileSync(installedImage, "utf8"), appScript);
      NodeAssert.equal(NodeFS.readFileSync(entry, "utf8"), before);
      NodeAssert.equal(NodeFS.existsSync(launcher), false);

      const optedInInstall = install(true);
      NodeAssert.equal(optedInInstall.status, 0, optedInInstall.stderr + optedInInstall.stdout);
      NodeAssert.equal(NodeFS.statSync(launcher).mode & 0o777, 0o700);
      NodeAssert.ok(NodeFS.readFileSync(entry, "utf8").includes(`Exec="${launcher}" %U`));
      const appDir = NodePath.dirname(installedImage);
      const backup = NodeFS.readdirSync(appDir).find((name) =>
        name.startsWith("T3-Code-Personal.AppImage.backup-"),
      );
      NodeAssert.ok(backup);
      NodeAssert.equal(NodeFS.readFileSync(NodePath.join(appDir, backup), "utf8"), appScript);

      const uri = "t3code-personal://thread/one?text=two%20words&more=1";
      const extra = "argument with spaces";
      const cold = launch(launcher, uri, extra);
      NodeAssert.deepEqual(cold, ["true", launcher, "1", cold[3], "", uri, extra, "700"]);
      NodeAssert.equal(NodeFS.existsSync(cold[3]!), false);

      const mount = NodePath.join(root, "mount");
      NodeFS.mkdirSync(mount);
      const executable = NodePath.join(mount, "electron");
      NodeFS.copyFileSync("/bin/cat", executable);
      NodeFS.writeFileSync(NodePath.join(mount, "AppRun"), appScript, { mode: 0o700 });
      const runningApp = NodeChildProcess.spawn(executable, {
        stdio: ["pipe", "ignore", "ignore"],
      });
      const closed = NodeEvents.EventEmitter.once(runningApp, "close");
      try {
        await NodeEvents.EventEmitter.once(runningApp, "spawn");
        NodeAssert.ok(runningApp.pid);
        const renderer = new URL(
          "../apps/desktop/src/app/DesktopLinuxUrlHandler.ts",
          import.meta.url,
        );
        const renderedHelper = NodeChildProcess.execFileSync(process.execPath, [
          "--input-type=module",
          "-e",
          "const { renderAppImageUrlHandler } = await import(process.argv[1]);" +
            "const [appImagePath, executablePath, pid] = process.argv.slice(2);" +
            "process.stdout.write(renderAppImageUrlHandler({ appImagePath, executablePath, pid: Number(pid) }));",
          renderer.href,
          installedImage,
          executable,
          String(runningApp.pid),
        ]);
        NodeFS.writeFileSync(helper, renderedHelper, { mode: 0o700 });
        NodeAssert.deepEqual(launch(launcher, uri, extra), [
          "true",
          launcher,
          "",
          "",
          `/proc/${runningApp.pid}/root${mount}`,
          uri,
          extra,
        ]);

        NodeFS.chmodSync(helper, 0o777);
        NodeAssert.equal(launch(launcher, uri)[2], "1");
        NodeFS.unlinkSync(helper);
        NodeFS.linkSync(launcher, helper);
        NodeAssert.equal(launch(launcher, uri)[2], "1");
        NodeFS.unlinkSync(helper);
        NodeFS.writeFileSync(helper, renderedHelper, { mode: 0o700 });
      } finally {
        runningApp.stdin?.end();
        await closed;
      }

      const stale = launch(launcher, uri);
      NodeAssert.equal(stale[2], "1");
      NodeAssert.equal(stale[4], "");
      NodeAssert.equal(NodeFS.existsSync(stale[3]!), false);

      const defaultReinstall = install(false);
      NodeAssert.equal(defaultReinstall.status, 0, defaultReinstall.stderr);
      NodeAssert.equal(NodeFS.readFileSync(entry, "utf8"), before);
      NodeAssert.equal(launch(launcher, uri)[0], "off");
      NodeAssert.deepEqual(NodeFS.readFileSync(existing), contents);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);
