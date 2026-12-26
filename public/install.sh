#!/bin/sh
# Shuimu on this computer, once:   curl -fsSL <site>/install | sh
#
# It puts the site's kit at ~/.shuimu/shuimu.py and the command `shuimu` in ~/.local/bin, then signs this computer in: one
# request names every coding agent found here (claude, codex, gemini, copilot, opencode…), you approve it once in the
# browser, and each gets a key of its own in ~/.config/<site>/. After that a session of theirs, in any folder, knows the
# site (the guide, installed as the skill `shuimu`) and acts with `shuimu`. Nothing asks you anything here.
#
# What follows `sh -s --` goes to `shuimu login`:
#   curl -fsSL <site>/install | sh -s -- --no-open            print the link instead of opening the browser
#   curl -fsSL <site>/install | sh -s -- --client codex       only this client (several: a,b)
#   curl -fsSL <site>/install | sh -s -- --no-hooks           leave the clients' hooks out (sessions then report nothing)
# SHUIMU_BIN names another folder for the command. Run it again any time: it updates the kit and keeps who is signed in.
set -eu
site="__SITE__"
# curl's --noproxy applies only to the first download. Keep this preview direct for npx and the Python kit too.
direct=""
if [ -n "$direct" ]; then
  # npm matches the bracketed IPv6 hostname, curl the bare address.
  if [ "$direct" = '::1' ]; then direct='::1,[::1]'; fi
  no_proxy=${no_proxy:-${NO_PROXY:-}}
  NO_PROXY=${NO_PROXY:-$no_proxy}
  if [ "$no_proxy" != '*' ]; then no_proxy="${no_proxy:+$no_proxy,}$direct"; fi
  if [ "$NO_PROXY" != '*' ]; then NO_PROXY="${NO_PROXY:+$NO_PROXY,}$direct"; fi
  export no_proxy NO_PROXY
fi
# The `shuimu` command, where this site hands one out: a computer with Node.js 20 or newer gets it, through npx,
# and each client gets Shuimu through its own plugin system. Without Node, a Node.js of its own (below); failing that,
# the kit further down does the same with python3.
cli=""
node_ok() { "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' 2>/dev/null; }
# Where this computer has no Node.js 20 or newer, a Node.js of Shuimu's own (12-18): the official build, checked against
# the sum written here, unpacked in ~/.shuimu/node and put on the PATH of this script alone. Nothing of the system
# changes. SHUIMU_NODE_MIRROR names another place to fetch it from (the sum still has to match); without a match, or on
# a system with no build here, the kit below goes on with python3 as before.
NODE_V=v26.15.1
if [ -n "$cli" ] && ! { command -v node >/dev/null 2>&1 && node_ok node && command -v npx >/dev/null 2>&1; }; then
  if [ ! -x "$HOME/.shuimu/node/bin/npx" ] || ! node_ok "$HOME/.shuimu/node/bin/node"; then
    case "$(uname -s)-$(uname -m)" in
      Darwin-arm64) plat=darwin-arm64 sum=61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515 ;;
      Darwin-x86_64) plat=darwin-x64 sum=e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32 ;;
      Linux-x86_64) plat=linux-x64 sum=1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd ;;
      Linux-aarch64|Linux-arm64) plat=linux-arm64 sum=445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5 ;;
      *) plat="" sum="" ;;
    esac
    if [ -n "$plat" ] && command -v tar >/dev/null 2>&1; then
      echo "Fetching Node.js $NODE_V for the shuimu command (in ~/.shuimu/node; nothing else changes)…" >&2
      f="node-$NODE_V-$plat.tar.gz" tmp=$(mktemp -d)
      for base in "${SHUIMU_NODE_MIRROR:-}" https://nodejs.org/dist https://registry.npmmirror.com/-/binary/node; do
        [ -n "$base" ] || continue
        if curl -fsSL --retry 2 --connect-timeout 15 "$base/$NODE_V/$f" -o "$tmp/$f" 2>/dev/null; then
          got=$( { shasum -a 256 "$tmp/$f" 2>/dev/null || sha256sum "$tmp/$f"; } | cut -d' ' -f1)
          [ "$got" = "$sum" ] && break
          echo "shuimu: the Node.js from $base did not match its checksum: not used." >&2
        fi
        rm -f "$tmp/$f"
      done
      if [ -f "$tmp/$f" ]; then
        mkdir -p "$HOME/.shuimu" && rm -rf "$HOME/.shuimu/node.new" && mkdir "$HOME/.shuimu/node.new"
        # the C headers and the docs are for building addons, which the command never does (64 MB of the 220)
        tar -xzf "$tmp/$f" -C "$HOME/.shuimu/node.new" --strip-components 1 && rm -rf "$HOME/.shuimu/node.new/include" "$HOME/.shuimu/node.new/share" "$HOME/.shuimu/node.new/CHANGELOG.md" \
          && rm -rf "$HOME/.shuimu/node" && mv "$HOME/.shuimu/node.new" "$HOME/.shuimu/node"
      fi
      rm -rf "$tmp"
    fi
  fi
  if [ -x "$HOME/.shuimu/node/bin/npx" ]; then PATH="$HOME/.shuimu/node/bin:$PATH"; export PATH; fi
fi
if [ -n "$cli" ] && command -v npx >/dev/null 2>&1 && node_ok node; then
  NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false exec npx -y --package="$cli" shuimu login --site "$site" --source "$cli" "$@"
fi
# The shuimu command signed this computer in before (it runs on the Node.js it was installed with, found or not on this
# shell's PATH): it goes on, and the kit is not set up beside it, which would report every session twice.
if [ -x "$HOME/.shuimu/bin/shuimu" ] && "$HOME/.shuimu/bin/shuimu" --version >/dev/null 2>&1; then
  exec "$HOME/.shuimu/bin/shuimu" login --site "$site" "$@"
fi
command -v python3 >/dev/null 2>&1 || {
  echo "shuimu: the kit runs on python3, and this shell has none on its PATH. If you are an agent in a sandbox, ask your person to run the /install command once in a shell on this computer." >&2
  exit 1
}
# The command goes where your shell already looks: ~/.local/bin when it is on your PATH (or nothing better is), else the
# first folder of your own on it. An agent that cannot find `shuimu` would connect a second time, for one folder.
bin=${SHUIMU_BIN:-}
if [ -z "$bin" ]; then
  bin=$HOME/.local/bin
  case ":$PATH:" in *":$bin:"*) ;; *)
    for d in "$HOME/bin" /opt/homebrew/bin /usr/local/bin; do
      case ":$PATH:" in *":$d:"*) if [ -d "$d" ] && [ -w "$d" ]; then bin=$d; break; fi ;; esac
    done ;;
  esac
fi
mkdir -p "$HOME/.shuimu" "$bin"
# `shuimu` there may be this kit's own from an earlier run, or the link the site's Slurm commands made for `shuimu wait`
# (slurm.sh install: a link to `slurm`, which the kit hands `shuimu wait` on to). Anything else is another program's and
# is left alone, before anything is written.
theirs=
if [ -L "$bin/shuimu" ]; then
  case "$(readlink "$bin/shuimu")" in slurm|*/slurm|*/.shuimu/bin/shuimu) ;; *) theirs=1 ;; esac
elif [ -e "$bin/shuimu" ] && ! grep -q '\.shuimu/shuimu\.py' "$bin/shuimu" 2>/dev/null; then
  theirs=1
fi
if [ -n "$theirs" ]; then
  echo "shuimu: $bin/shuimu is another program's. Name a folder for this command: curl -fsSL $site/install | SHUIMU_BIN=<folder on your PATH> sh" >&2
  exit 1
fi
# One computer holds one site's kit: its agents on another site keep their keys, and that site's line brings it back.
was=$(sed -n 's/^SITE = "\(.*\)"$/\1/p' "$HOME/.shuimu/shuimu.py" 2>/dev/null | head -n 1)
if [ -n "$was" ] && [ "$was" != "$site" ]; then
  echo "shuimu: this computer's shuimu was $was's. It is $site's from now on; the agents signed in there keep their keys, and that site's line moves it back."
fi
curl -fsSL "$site/shuimu.py" -o "$HOME/.shuimu/.shuimu.py.$$"
mv -f "$HOME/.shuimu/.shuimu.py.$$" "$HOME/.shuimu/shuimu.py"
rm -f "$bin/shuimu"
printf '#!/bin/sh\nexec python3 "$HOME/.shuimu/shuimu.py" "$@"\n' > "$bin/shuimu"
chmod +x "$bin/shuimu"
# Where no folder on the PATH could take the command, the shell's own profile learns of ~/.local/bin, once: a session an
# agent starts later looks for `shuimu` there. An earlier `shuimu` on the PATH is said, since it is the one that would run.
case ":$PATH:" in *":$bin:"*) rc= ;; *)
  case "${SHELL##*/}" in zsh) rc=$HOME/.zshrc ;; bash) rc=$HOME/.bashrc; [ -f "$rc" ] || rc=$HOME/.profile ;; fish) rc= ;; *) rc=$HOME/.profile ;; esac ;;
esac
# and zsh's login profile, even when this terminal finds it (through .zshrc): the `zsh -lc` an agent's client runs
# commands in (Codex) never reads .zshrc
for f in $rc $([ "${SHELL##*/}" = zsh ] && echo "$HOME/.zprofile"); do
  if [ "$bin" = "$HOME/.local/bin" ] && ! grep -q '\.local/bin' "$f" 2>/dev/null; then
    printf '\n# Shuimu: where the shuimu command is\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$f"
    echo "shuimu: added ~/.local/bin to your PATH in ${f#"$HOME"/} (terminals opened from now on find \`shuimu\`)."
  fi
done
first=$(command -v shuimu 2>/dev/null || true)
if [ -n "$first" ] && [ "$first" != "$bin/shuimu" ]; then
  echo "shuimu: another \`shuimu\` comes first on your PATH ($first); this one is $bin/shuimu." >&2
fi
exec python3 "$HOME/.shuimu/shuimu.py" login "$@"
