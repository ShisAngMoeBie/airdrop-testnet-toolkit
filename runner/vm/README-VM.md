# GhostBird on a VM (everyday use) v0.6.1
NFSW GhostBird crew: 0xindy, aoxy, agnarez, dra69on, 0xfinu, zync | claude.ai research © 2026

Not tested on a live VM by the author (the sandbox had no network). Try it with a throwaway wallet first.

## How the pieces fit
- **VM** (Ubuntu 22.04/24.04 or Debian 12, 2 vCPU / 4 GB RAM is comfortable) runs Node, Chromium and a small VNC desktop.
- **VNC desktop** `:1` listens on **localhost only**. You reach it through an SSH tunnel, so nothing is exposed to the internet.
- **Terminal (SSH + tmux)** is where the vault password, `Allow this origin?` and every `SIGN? [y/N]` prompt appear. The browser window and the approvals live in different places on purpose: a page can never click your approvals.

## Install (once)
    git clone / unzip the project on the VM, then:
    bash vm/setup-vm.sh
    node vault.mjs init            # or: node vault.mjs import phrase

## Every day
    # on your PC
    ssh -L 5901:localhost:5901 you@vm-ip
    # open a VNC viewer to localhost:5901
    # on the VM (inside the SSH session)
    tmux new -A -s gb
    ghostbird https://some-dapp.example
Detach with `Ctrl+b d`; the browser keeps running. Re-attach with `tmux attach -t gb`. Restarting the browser needs the vault password again (by design). Your profile (cookies, logins, extension data) persists in `ghostbird-profile/`.

## New flags (v0.6.1)
| Flag / env | Effect |
|---|---|
| `--vm` or `GHOSTBIRD_VM=1` | `--disable-gpu --disable-dev-shm-usage` (VMs have no GPU and a tiny /dev/shm) |
| `--no-sandbox` or `GHOSTBIRD_NO_SANDBOX=1` | Needed only if Chromium reports "No usable sandbox" (common on Ubuntu 24.04 with restricted user namespaces) or you run as root. Weakens browser isolation: browse only sites you trust. Printed as a warning every start. |
| `GHOSTBIRD_WINDOW=1280x800` | Window size and position (match the VNC geometry) |
| `GHOSTBIRD_CHROMIUM_ARGS="--a;--b"` | Extra safe flags. Remote debugging, `--disable-web-security` and extension-loading flags are refused. |

## Hardening checklist
1. Do not open port 5901 (or any VNC/RDP port) in the cloud firewall. SSH only, key login, password login off.
2. Use a normal user, not root. Use `--no-sandbox` only if you must.
3. Keep `ghostbird.vault.json` and `ghostbird-profile/` out of git and out of VM snapshots you share. Make an encrypted backup with `node vault.mjs backup --out <file>`.
4. Everyday-use wallet = small balance. Mainnet signs real transactions: keep `--approve` on (the `ghostbird` launcher does) and read each request.
5. Extension wallets (MetaMask etc.) bypass the approval flow: use `--no-inject` when you want one of them alone.
6. Update regularly: `sudo apt upgrade`, `npm update playwright && npx playwright install chromium`.

## Troubleshooting
- Black/blank VNC screen: `systemctl --user restart ghostbird-vnc`.
- "Missing X server or $DISPLAY": launch through `ghostbird` (sets `DISPLAY=:1`) or `export DISPLAY=:1`.
- "No usable sandbox": add `--no-sandbox` (see above).
- Crashes on heavy pages: raise VM RAM, keep `--vm`.
- Service stops after logout: `sudo loginctl enable-linger $USER` (the setup script does this).
