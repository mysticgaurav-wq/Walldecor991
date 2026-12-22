import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {orderFromQuote,confirmedValue} from '../src/utils/unified14.ts';
const q={id:'qt138-123',userId:'me',customerPhone:'0000000000',customerName:'Demo',quoteNumber:'WD99-demo',status:'Approved',grandTotal:1000,items:[{productName:'Wallpaper',quantity:2,receipts138:[{amount:500}],cost:123}]};
test('order has a stable key, full agreed amount and no payment or cost fields',()=>{
 const o=orderFromQuote(q,'me');
 assert.equal(o.id,'ord-qt138-123');assert.equal(o.totalValue,1000);
 assert.equal(o.itemsSummary,'Wallpaper × 2');assert.ok(!JSON.stringify(o).includes('receipts138'));
});
test('reject another account and non-approved quotes',()=>{
 assert.throws(()=>orderFromQuote(q,'another'));
 for(const status of ['Draft','Archived','Sent'])assert.throws(()=>orderFromQuote({...q,status},'me'));
});
test('exclude cancelled orders and unconfirmed enquiries',()=>{
 assert.equal(confirmedValue(['Cancelled','Confirmed','Dispatched','Delivered','New Enquiry','In Review'].map(status=>({status,totalValue:2.5}))),7.5);
});
test('one importer menu and unified catalogue actions',()=>{
 const dash=readFileSync('src/pages/AdminDashboardPage.tsx','utf8'),hub=readFileSync('src/components/admin/CatalogueManagementHub.tsx','utf8');
 assert.equal(dash.match(/id: 'universal-import'/g)?.length,1);
 assert.doesNotMatch(dash,/id: 'pdf-import'|setAdminSection\('pdf-import'\)/);
 assert.doesNotMatch(hub,/setActiveTab\('pdf-import'\)/);
 assert.match(hub,/onJumpToAdminSection\('universal-import'\)/);
});
