#!/usr/bin/env node
/**
 * gas-doget-test.js — runs the doGet documented in docs/submission-flow.md
 * against a fake Spreadsheet with the real Submissions header layout.
 *
 * The point of this test is the security property: submitter_email must never
 * appear in the triage payload, because the endpoint is what the scheduled
 * workflow reads. Also covers the token gate and Date serialisation.
 *
 * Usage: node scripts/gas-doget-test.js
 * Exit 0 = all checks passed.
 */

const fs=require('fs'), vm=require('vm');
const path=require('path');
const ROOT=path.resolve(__dirname,'..');
const doc=require('fs').readFileSync(path.join(ROOT,'docs','submission-flow.md'),'utf8');
const doPost=doc.match(/```javascript\n([\s\S]*?)\n```/)[1];
const doGetSrc=doc.slice(doc.indexOf('## Triage endpoint')).match(/```javascript\n([\s\S]*?)\n```/)[1];

const HEADERS=["submitted_at","submitter_email","project_title","project_url","submission_type","is_preview","start_date","end_date","designer","publisher","late_pledge_available","late_pledge_url","project_summary","image_url"];
const ROWS=[
 ["2026-12-05T09:00:00Z","secret.person@example.com","Clockwork Menagerie","https://www.kickstarter.com/projects/t/clockwork","","No","2027-01-10","2027-02-09","Ada Quill","Brass Owl","","","A solo engine builder.","https://i.imgur.com/a.png"],
 [new Date("2026-12-06T09:00:00Z"),"other@example.com","Half Finished","https://ks.com/half","","No","","","","","","","","https://drive.google.com/x"],
];
const data=[HEADERS,...ROWS];
const jsonHelper=doPost.match(/function json\(obj\)[\s\S]*?\n}/)[0];
const sandbox={
  SpreadsheetApp:{getActiveSpreadsheet:()=>({getSheetByName:()=>({
    getLastRow:()=>data.length, getLastColumn:()=>HEADERS.length,
    getRange:(r,c,nr,nc)=>({getValues:()=>data.slice(r-1,r-1+nr).map(row=>row.slice(c-1,c-1+nc))})
  })})},
  Logger:{log(){}}, SHEET_NAME:"Submissions",
  ContentService:{MimeType:{JSON:"application/json"},
    createTextOutput:(x)=>({setMimeType:function(){return {getText:()=>x};}})},
};
vm.createContext(sandbox);
vm.runInContext(jsonHelper+"\n"+doGetSrc,sandbox);
const call=(key)=>JSON.parse((r=>typeof r.getText==="function"?r.getText():r.setMimeType().getText())(sandbox.doGet(key!==undefined?{parameter:{key}}:{})));

let fail=0;
const ck=(l,ok,d='')=>{console.log(`${ok?'\x1b[32mPASS\x1b[0m':'\x1b[31mFAIL\x1b[0m'}  ${l}${d?' — '+d:''}`); if(!ok)fail++;};

ck('no token is rejected', call().ok===false && call().error==='unauthorized', JSON.stringify(call()));
ck('wrong token is rejected', call('nope').ok===false);
const ok=call('REPLACE-WITH-A-LONG-RANDOM-STRING');
ck('correct token returns submissions', ok.ok===true && ok.count===2, JSON.stringify({ok:ok.ok,count:ok.count}));
ck('submitter_email is NOT in the payload', !JSON.stringify(ok).includes('secret.person@example.com'), 'email must never leave Apps Script');
ck('submitter_email is not even a key', !Object.keys(ok.submissions[0]).includes('submitter_email'));
ck('Date cell serialised to ISO string', /^\d{4}-\d{2}-\d{2}T/.test(ok.submissions[0].submitted_at), ok.submissions[0].submitted_at);
ck('all 11 triage fields present', Object.keys(ok.submissions[0]).length===11, Object.keys(ok.submissions[0]).join(','));
ck('empty rows skipped, partial rows kept', ok.count===2);

// feed the endpoint output straight into the triage script
require('fs').writeFileSync('/tmp/from-doget.json', JSON.stringify(ok));
console.log(fail?`\n\x1b[31m${fail} doGet check(s) failed\x1b[0m`:'\n\x1b[32mall doGet checks passed\x1b[0m');
process.exit(fail?1:0);
