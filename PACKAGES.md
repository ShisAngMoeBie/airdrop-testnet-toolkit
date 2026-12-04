# Packages

Manifests are prepared. **Nothing has been published to any package registry
yet** — publishing needs registry credentials (npm / PyPI / GitHub Packages)
that are not wired up here, and the tools work fine straight from this repo.

## What exists

| Manifest | Covers | Install locally |
|---|---|---|
| `package.json` (repo root) | JS tools: chain scout (`scout/`), dApp bridge (`dapp-bridge/`) | `npm install` (scout itself has zero deps) |
| `runner/package.json` | GhostBird dApp runner (parked; see `runner/USAGE-SAFETY.md`) | `cd runner && npm install` |
| `pyproject.toml` (repo root) | Python farming + faucet scripts (`farming/`, `faucets/`) | `pip install -e .` in your own venv |

## How to publish later

### npm (public)

```bash
npm login
npm publish --access public
```

The root `package.json` name is `airdrop-testnet-toolkit`. Check name
availability first (`npm view airdrop-testnet-toolkit`); rename to a scoped
name (`@shisangmoebie/airdrop-testnet-toolkit`) if taken.

### GitHub Packages (npm)

1. Rename the package to `@shisangmoebie/airdrop-testnet-toolkit`.
2. Add `"publishConfig": { "registry": "https://npm.pkg.github.com" }`.
3. Authenticate with a classic PAT that has `write:packages`, then
   `npm publish`.

### PyPI

```bash
python -m build
twine upload dist/*
```

Needs a PyPI account + API token. The project name is
`airdrop-testnet-farming`; check availability on pypi.org first.

## Safety

- Never publish a build that includes local key files. The manifests list
  only code and docs; keys are read at runtime from files outside this repo.
- Re-run the secret sweep in `SECURITY.md` before any publish.
