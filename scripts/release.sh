#!/bin/bash
# Publishes a new version of the Obsidian plugin.
# Usage: npm run release -- 1.0.1
set -euo pipefail
cd "$(dirname "$0")/.."

version="${1:-}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: npm run release -- x.y.z" >&2
  exit 1
fi
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Commit or stash your changes first." >&2
  exit 1
fi
if git rev-parse -q --verify "refs/tags/$version" >/dev/null; then
  echo "Tag $version already exists." >&2
  exit 1
fi

# The manifest, versions.json and package.json must all agree on the version.
node - "$version" <<'EOF'
const fs = require('fs')
const version = process.argv[2]
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'))
manifest.version = version
write('manifest.json', manifest)
const versions = JSON.parse(fs.readFileSync('versions.json', 'utf8'))
versions[version] = manifest.minAppVersion
write('versions.json', versions)
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
pkg.version = version
write('package.json', pkg)
EOF

npm test
npm run lint
npm run obsidian

git add manifest.json versions.json package.json
git commit -m "Release $version"
git tag "$version"
git push
git push origin "$version"

# The tag must equal the manifest version exactly: Obsidian downloads the release with that tag.
gh release create "$version" --title "$version" --generate-notes \
  build/obsidian/main.js build/obsidian/manifest.json build/obsidian/styles.css
echo "Released $version"
