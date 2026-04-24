/* eslint-disable no-console */
const c = require('../coverage/coverage-summary.json');

const rows = Object.entries(c)
  .filter(([f]) => f !== 'total')
  .map(([f, d]) => ({
    file: f.replace(process.cwd() + '/', ''),
    branch: d.branches.pct,
    branchMissed: d.branches.total - d.branches.covered,
    stmt: d.statements.pct,
  }))
  .filter((r) => r.branch < 70)
  .sort((a, b) => a.branch - b.branch)
  .slice(0, 20);

console.log('\n=== FILES WITH BRANCH COVERAGE < 70% ===\n');
console.log('Branch%  Missed  Stmt%   File');
console.log('-------  ------  ------  ----');
rows.forEach((r) => {
  console.log(
    r.branch.toFixed(1).padStart(7) +
      '%  ' +
      String(r.branchMissed).padStart(6) +
      '  ' +
      r.stmt.toFixed(1).padStart(5) +
      '%   ' +
      r.file
  );
});

const total = c['total'];
console.log('\n=== CURRENT TOTALS ===');
console.log('Branch:     ' + total.branches.pct + '%  (need 65%)');
console.log('Statements: ' + total.statements.pct + '%  (need 78%)');
console.log('Lines:      ' + total.lines.pct + '%  (need 78%)');
console.log('Functions:  ' + total.functions.pct + '%');

