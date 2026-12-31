import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanQualityFileChanges,qualityFileResponse} from '../src/quality-files.js';
const pdf={name:'synthetic.pdf',type:'application/pdf',base64:btoa('%PDF-1.7\nSynthetic evidence\n%%EOF')};
test('quality files validate content, filename, canonical base64 and size without allowing active content formats',()=>{
 const file=cleanQualityFileChanges({add:[pdf]}).add[0];assert.equal(file.byte_size,atob(pdf.base64).length);assert.equal(file.file_name,pdf.name);
 for(const patch of [{name:'bad.html'},{name:'../file.pdf'},{name:'bad\r\n.pdf'},{type:'image/svg+xml'},{base64:btoa('<html>not PDF</html>')},{base64:'?'},{base64:btoa('%PDF-'+ 'x'.repeat(1048576))}])assert.throws(()=>cleanQualityFileChanges({add:[{...pdf,...patch}]}));
 assert.throws(()=>cleanQualityFileChanges({add:Array(6).fill(pdf)}));assert.throws(()=>cleanQualityFileChanges({remove:['a','a']}));
 assert.equal(cleanQualityFileChanges({add:[{...pdf,base64:btoa('%PDF-'+ 'x'.repeat(1048576-5))}]}).add[0].byte_size,1048576);
 for(const [name,type,bytes]of [['test.png','image/png','\x89PNG\r\n\x1a\nsynthetic'],['test.jpg','image/jpeg','\xff\xd8\xffsynthetic'],['test.webp','image/webp','RIFF1234WEBPsynthetic']])assert.equal(cleanQualityFileChanges({add:[{name,type,base64:btoa(bytes)}]}).add.length,1);
});
test('quality downloads are attachments with private caching and encoded names',async()=>{
 const file=cleanQualityFileChanges({add:[{...pdf,name:'หลักฐานสังเคราะห์.pdf'}]}).add[0],response=qualityFileResponse(file);
 assert.equal(response.headers.get('content-type'),'application/pdf');assert.ok(response.headers.get('content-disposition').startsWith('attachment;'));assert.ok(response.headers.get('content-disposition').includes('filename*=UTF-8'));assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(await response.text(),atob(pdf.base64));
});
