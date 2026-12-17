const {test} = require('node:test');
const assert = require('node:assert/strict');
const {validateData,escapeHTML,FIELD_GROUPS} = require('../central-atestados.js');
test('escapa conteúdo clínico em HTML',()=>assert.equal(escapeHTML('<script>"&'), '&lt;script&gt;&quot;&amp;'));
test('valida datas e documentação',()=>{
 const d={birth:'2020-01-01',examDate:'2026-12-15',issueDate:'2026-12-16',rabiesStatus:'Comprovante apresentado / Record reviewed',rabiesDate:'2026-01-01',rabiesProduct:'Vacina'};
 assert.deepEqual(validateData(d,'2026-12-16'),[]);
 assert.ok(validateData({...d,birth:'2030-01-01'},'2026-12-16').length);
 assert.ok(validateData({...d,rabiesProduct:''},'2026-12-16').length);
 assert.ok(validateData({...d,issueDate:'2027-01-01'},'2026-12-16').length);
});
test('campos únicos',()=>{
 const names=Object.values(FIELD_GROUPS).flat().map(f=>f[0]);
 assert.equal(new Set(names).size,names.length);
});
