// Run before every upload: node stamp.js
// Tells sw.js which files there are and gives them a new version, so iPhones fetch the new page.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const files = fs.readdirSync(__dirname).filter(name => /\.(html|js|css)$/.test(name) && !['sw.js', 'stamp.js'].includes(name)).sort();
const file = path.join(__dirname, 'sw.js'), hash = crypto.createHash('sha256');
const list = `const FILES = ${JSON.stringify(['./', ...files])};`.replace(/"/g, "'").replace(/,/g, ', ');
const code = fs.readFileSync(file, 'utf8').replace(/^const FILES = .*$/m, list);
for (const name of files) hash.update(name).update(fs.readFileSync(path.join(__dirname, name)));
const version = hash.update(code.replace(/^const VERSION = .*$/m, '')).digest('hex').slice(0, 10);
fs.writeFileSync(file, code.replace(/^const VERSION = .*$/m, `const VERSION = '${version}';`));
console.log(version, files.length, 'files');
