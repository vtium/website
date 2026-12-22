# VTium websites

This repository builds a local nginx preview of the console documentation, library reference, and downloads. GitHub Actions saves the tested static files, nginx configuration, and screenshots as a review artifact. The workflow has read access. It makes no production deployment or DNS change.

| Host in the preview | Source |
|---|---|
| `vtium.org` | [Console documentation and rustdoc](https://github.com/vtium/vtium) |
| `lib.vtium.org` | [Library guide, API, and Rust source](https://github.com/vtium/libvtium-docs) |
| `packages.vtium.org` | Links to named release assets on GitHub |
| `vtium.io`, `vtium.com`, and the three `www` names | Temporary redirects to the same path and query at `vtium.org` |

The console, library, and demo stay on GitHub Pages during review. The embedded demo loads from GitHub Pages when you click its button. The browser contacts GitHub directly for downloads. The nginx image excludes the release archives. Package indexes and subscription commands stay unavailable until the corresponding native clients pass.

## Stage APT metadata

The site has no APT routes until a reviewed snapshot is present. The [Debian recipe](https://github.com/vtium/vtium-debian/blob/main/apt.md) prepares one directory per suite from verified release assets. Sign each Release on the trusted release machine. Copy only the following files under `packages/apt/SUITE/`, with the same paths for each of `trixie`, `noble` and `resolute`.

- `vtium-SUITE.sources` contains the repository address and its public key.
- `dists/SUITE/InRelease` contains the signed index hashes and validity period.
- `dists/SUITE/main/binary-amd64/Packages` and `Packages.gz` describe the approved pair.
- `routes.tsv` maps the two native paths to the GitHub release assets and records their SHA-256 digests.

Run `python3 -B scripts/test_apt.py` with GnuPG and gpgv. The build checks the source against the pinned public key, verifies the signature, dates, hashes and package names, and generates exact nginx locations. The container serves metadata and redirects package requests to the corresponding immutable releases. Unknown paths return 404. No package archive or signing credential belongs in this repository.

Before replacing a package version, append the old routes to `packages/apt-history.tsv` with the suite and a tab before each row. Keep those rows for clients with cached indexes. Check the previous and new routes in the preview. Renew the signed metadata before expiry even if the package version stays the same. The build refuses an expired snapshot. Keep the previous revision available for rollback within its validity period.

Test the public routes with each native client before advertising a source on the download page. Check the fingerprint, refresh with strict error handling, install by name, upgrade and remove the packages. Verify rejection of a wrong key and changed bytes in the isolated preview.

## Build and inspect

Use Linux with Docker, Bash, Git, GitHub CLI, jq, curl, OpenSSL, Node.js 22 or later, npm, Python 3.12 with venv, GNU Make, and Rust through rustup. Install the development files for libudev, libxkbcommon, libsystemd, and libseat. The [workflow](.github/workflows/preview.yml) lists Ubuntu package names.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
node scripts/test.mjs
node scripts/stage.mjs verify
scripts/build
scripts/preview
```

Set `CHROMIUM` to an installed Chromium executable to skip the browser download. The build uses fresh source directories under `target/`. The console builds the docs and API from the same commit. The library project selects its own engine revision.

The browser uses an isolated profile, a temporary certificate, and a loopback HTTPS server for the preview host names. It leaves the machine's DNS and trust settings alone. Set `CHECK_DEMO=1` to allow the live GitHub Pages iframe. Other external destinations are disabled in this browser. Inspect the actual URLs in [releases.json](releases.json) to download files in your regular browser.

Run `scripts/check` and `scripts/browser` to check the existing image again. The first uses a read-only container without external networking. It checks the aliases, Rust links, package host, and unknown paths. The second follows the redirects, searches the console docs, checks desktop and mobile layouts, and opens Rust source. Screenshots go to `target/screens/`.

## Update a release

Select full Git commit IDs and a published release tag in [pins.json](pins.json). The console docs can preview a candidate while the download page names an earlier release. Update the download tag only after both the console and demo releases exist.

```sh
node scripts/stage.mjs refresh
node scripts/test.mjs
node scripts/stage.mjs verify
git diff -- pins.json releases.json
```

Check the diff against the upstream release records before committing it. The build checks the release owner, tag, names, sizes, and SHA-256 digests against GitHub and the two checksum files. It requires an immutable console release. The demo's earlier release can change, so the build compares it with the reviewed pins on every run. A checksum list hosted with an archive alone cannot establish who built it. Follow each upstream project's verification instructions.

## Prepare a private Google Cloud review

The [Cloud Build file](cloudbuild.yaml) has no trigger. It uses only a reviewed site bundle and creates a private preview service if a maintainer submits it. The website needs neither production signing credentials nor DNS access.

1. Select a successful run from the reviewed commit. Download its website artifact into an empty directory. Check `sha256sum --check SHA256SUMS`, then unpack `tar -xzf preview.tar.gz`. Check the two pins, the release manifest, and the screenshot set. Only use a trusted run.
2. Rebuild locally with `docker build --network=none -t vtium-site:preview .`. Use the matching checkout's `scripts/check` and `scripts/browser` against that image.
3. With the maintainer present, confirm the project, billing, region, repository, runtime identity, and build identity. Prepare Cloud Build, Artifact Registry, and Cloud Run. The proposed defaults use a Docker repository called `vtium` in `us-central1` and a dedicated `vtium-site-run` identity. Review the IAM grants and budget before creating anything.
4. After approval, submit the unpacked directory with `gcloud builds submit --project "$PROJECT_ID" --config cloudbuild.yaml .`. The preview uses a build-specific image tag and allows zero to two instances. Check the authenticated service's `/site-health` endpoint. Unknown host names return 404 for ordinary pages.
5. Review domain routing, TLS termination, cache behavior, and rollback separately. Confirm Host header handling against the preview before routing users. Keep the working Pages sites available. No step here changes DNS.

See the [distribution tracker](https://github.com/vtium/vtium/issues/574) and the [hosting plan](https://github.com/vtium/vtium/issues/573).
