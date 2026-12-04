#!/usr/bin/env bash
# GhostBird VM setup v0.6.1 (NFSW GhostBird crew | claude.ai research © 2026)
# For Ubuntu 22.04/24.04 or Debian 12 VMs. Run as a NORMAL user with sudo (not root):  bash vm/setup-vm.sh
# Installs: Node 22 LTS, project deps, Playwright Chromium (+ system libs), TigerVNC desktop (localhost only), openbox, xterm, tmux.
# NOT tested on a live VM by the author (sandbox had no network): read it before you run it.
set -euo pipefail
[ "$(id -u)" -ne 0 ] || { echo "Run as a normal user with sudo, not root."; exit 1; }
HERE="$(cd "$(dirname "$0")/.." && pwd)"
GEOM="${GHOSTBIRD_GEOMETRY:-1280x800}"

echo "== 1/6 system packages"
sudo apt-get update
sudo apt-get install -y curl ca-certificates unzip tmux xterm openbox tigervnc-standalone-server tigervnc-common dbus-x11 fonts-liberation fonts-noto-color-emoji

echo "== 2/6 Node.js 22 LTS (NodeSource)"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

echo "== 3/6 project dependencies + offline tests"
cd "$HERE"
npm install
npx playwright install --with-deps chromium
npm test

echo "== 4/6 VNC desktop (bound to localhost only; reach it through an SSH tunnel)"
mkdir -p ~/.vnc
cat > ~/.vnc/xstartup <<'XS'
#!/bin/sh
unset SESSION_MANAGER DBUS_SESSION_BUS_ADDRESS
exec dbus-launch --exit-with-session openbox-session
XS
chmod 700 ~/.vnc/xstartup
if [ ! -f ~/.vnc/passwd ]; then echo "Choose a VNC password (6-8 chars used by VNC; the SSH tunnel is the real protection):"; vncpasswd; fi

echo "== 5/6 systemd user service so the desktop survives logouts and reboots"
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/ghostbird-vnc.service <<UNIT
[Unit]
Description=GhostBird VNC desktop :1 (localhost only)
[Service]
Type=forking
ExecStartPre=-/usr/bin/vncserver -kill :1
ExecStart=/usr/bin/vncserver :1 -localhost yes -geometry $GEOM -depth 24 -SecurityTypes VncAuth
ExecStop=/usr/bin/vncserver -kill :1
Restart=on-failure
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now ghostbird-vnc.service
sudo loginctl enable-linger "$USER"

echo "== 6/6 launcher"
mkdir -p ~/.local/bin
cat > ~/.local/bin/ghostbird <<LAUNCH
#!/usr/bin/env bash
# Starts the GhostBird dapp browser inside the VNC desktop. Run it from an SSH session (best inside tmux): approvals + vault password appear HERE.
export DISPLAY=:1
export GHOSTBIRD_WINDOW=\${GHOSTBIRD_WINDOW:-$GEOM}
cd "$HERE" && exec node browser.mjs --vm --approve "\$@"
LAUNCH
chmod 755 ~/.local/bin/ghostbird
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc;; esac

cat <<DONE

Done. Next:
  1. Create your wallet:        cd $HERE && node vault.mjs init     (write the phrase down OFFLINE)
  2. On YOUR PC open a tunnel:  ssh -L 5901:localhost:5901 $USER@<vm-ip>
  3. Connect a VNC viewer to    localhost:5901   (TigerVNC viewer, RealVNC, Remmina ...)
  4. On the VM, in tmux:        tmux new -s gb ; ghostbird https://app.uniswap.org
     The browser window appears in the VNC desktop; the vault password and y/N prompts stay in your SSH terminal.
Do NOT open port 5901 in the cloud firewall.
DONE
