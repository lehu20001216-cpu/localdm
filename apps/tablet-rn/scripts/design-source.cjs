// The design archive is deliberately untracked. A linked checkout reads the
// primary checkout's originals, never its generated app files or snapshots.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const local = path.resolve(__dirname, '../../../docs/ui-redesign');
function primary() {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    { cwd: __dirname, encoding: 'utf8' }).trim();
  return path.join(path.dirname(common), 'docs/ui-redesign');
}

module.exports = fs.existsSync(local) ? local : primary();
