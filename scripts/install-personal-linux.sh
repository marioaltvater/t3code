#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
artifact="${1:-}"
if [[ -z "$artifact" ]]; then
  shopt -s nullglob
  artifacts=("$repo_dir"/release/personal/T3-Code-Personal-*.AppImage)
  if [[ ${#artifacts[@]} -ne 1 ]]; then
    echo "Pass the AppImage path when release/personal does not contain exactly one build." >&2
    exit 1
  fi
  artifact="${artifacts[0]}"
fi
if [[ ! -f "$artifact" ]]; then
  echo "Build the app first with pnpm fork:desktop:build, or pass an AppImage path." >&2
  exit 1
fi
app_dir="$HOME/Applications"
data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
applications_dir="$data_dir/applications"
icon_dir="$data_dir/icons"
app_path="$app_dir/T3-Code-Personal.AppImage"
launcher_dir="$data_dir/com.marioaltvater.T3Code"
launcher_path="$launcher_dir/launch-personal"
enable_local_codex_usage="${T3CODE_LOCAL_CODEX_USAGE:-false}"
mkdir -p "$app_dir" "$applications_dir" "$icon_dir"
# Hold the lock through replacement so parallel installers cannot validate against a stale baseline.
exec 9>"$app_dir/.T3-Code-Personal.install.lock"
flock -n 9 || { echo "Another personal T3 install is running." >&2; exit 1; }
temporary_app="$(mktemp "$app_dir/.T3-Code-Personal.XXXXXXXX")"
temporary_launcher=""
trap 'rm -f "$temporary_app" ${temporary_launcher:+"$temporary_launcher"}' EXIT
cp "$artifact" "$temporary_app"
chmod 755 "$temporary_app"
[[ "$(sha256sum "$artifact" | cut -d' ' -f1)" = "$(sha256sum "$temporary_app" | cut -d' ' -f1)" ]]
node "$repo_dir/scripts/personal-install-guard.ts" "$repo_dir" "$temporary_app" "$app_path"
exec_target="\"$app_path\""
# An existing protocol entry can still reference the wrapper after a default reinstall.
if [[ "$enable_local_codex_usage" == true || ( -f "$launcher_path" && ! -L "$launcher_path" ) ]]; then
  mkdir -p -m 700 "$launcher_dir"
  temporary_launcher="$(mktemp "$launcher_dir/.launch-personal.XXXXXXXX")"
  exec_target="$(node --input-type=module - \
    "$repo_dir" "$app_path" "$launcher_path" "$temporary_launcher" "$enable_local_codex_usage" <<'JS'
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
const [repo, appImagePath, launcherPath, temporaryLauncher, optIn] = process.argv.slice(2);
const {
  escapeDesktopEntryExecArgument,
  renderPersonalAppImageLauncher,
} = await import(pathToFileURL(join(repo, "apps/desktop/src/app/DesktopLinuxUrlHandler.ts")).href);
const enableLocalCodexUsage = optIn === "true";
writeFileSync(temporaryLauncher, renderPersonalAppImageLauncher({
  appImagePath,
  launcherPath,
  helperPath: join(dirname(launcherPath), "open-url"),
  enableLocalCodexUsage,
}));
process.stdout.write(escapeDesktopEntryExecArgument(enableLocalCodexUsage ? launcherPath : appImagePath));
JS
)"
  chmod 700 "$temporary_launcher"
fi
if [[ -e "$app_path" ]]; then
  backup_path="$(mktemp "$app_path.backup-$(date +%Y%m%d-%H%M%S).XXXXXXXX")"
  cp -p "$app_path" "$backup_path"
fi
mv "$temporary_app" "$app_path"
if [[ -n "${temporary_launcher:-}" ]]; then
  mv -fT "$temporary_launcher" "$launcher_path"
fi
cp "$repo_dir/assets/prod/black-universal-1024.png" "$icon_dir/t3-code-personal.png"
cat > "$applications_dir/t3-code-personal.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=T3 Code Personal
Comment=Personal T3 Code fork with the Codex interface
Exec=$exec_target %U
Icon=$icon_dir/t3-code-personal.png
Terminal=false
Categories=Development;
StartupWMClass=t3code-personal
StartupNotify=true
DESKTOP
if command -v desktop-file-validate >/dev/null 2>&1; then
  desktop-file-validate "$applications_dir/t3-code-personal.desktop"
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$applications_dir"
fi
printf 'Installed %s\nLaunch T3 Code Personal from your application menu.\n' "$app_path"
