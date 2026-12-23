/* WarehouseOps inventory movement totals. Files and matching stay in this tab. */
(function(root){
"use strict";
const clean=x=>String(x??"").trim().replace(/\s+/g," ");
const header=x=>clean(x).toLowerCase().replace(/[^a-z0-9]/g,"");
const person=x=>clean(x).toLowerCase();
const part=x=>clean(x).toUpperCase().replace(/\s/g,"");
const isOH01=x=>/^(?:OH01|OH01\s*[-–(])/.test(clean(x).toUpperCase());
const eastern=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
function day(x){
 if(x&&typeof x.toDate==="function")return day(x.toDate());
 if(x&&typeof x==="object"&&Number.isFinite(x.seconds))return day(new Date(x.seconds*1000));
 if(x instanceof Date&&Number.isFinite(x.getTime())){const p=Object.fromEntries(eastern.formatToParts(x).map(v=>[v.type,v.value]));return p.year+"-"+p.month+"-"+p.day}
 if(typeof x==="number"&&x>=20000&&x<=90000)return new Date((Math.floor(x)-25569)*86400000).toISOString().slice(0,10);
 const t=clean(x);if(/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(t)){const d=new Date(t);if(Number.isFinite(d.getTime()))return day(d)}
 const iso=t.match(/^(\d{4})-(\d\d)-(\d\d)(?:$|[ T])/),us=t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$| )/);
 if(!iso&&!us)return "";const [y,m,d]=iso?iso.slice(1):[us[3],us[1],us[2]],key=y+"-"+m.padStart(2,"0")+"-"+d.padStart(2,"0"),value=new Date(key+"T00:00:00Z");
 return Number.isFinite(value.getTime())&&value.toISOString().slice(0,10)===key?key:"";
}
function qty(x){if(clean(x)==="")return null;const n=Number(clean(x).replace(/,/g,""));return Number.isFinite(n)&&n>0?n:null}
function timeKey(x){if(typeof x==="number"&&x>=0&&x<1)return new Date(Math.round(x*86400000)).toISOString().slice(11,19);return clean(x)}
function parseGrid(grid,confirmedDate=""){
 let cols,index=-1;
 for(let i=0;i<Math.min(grid.length,60);i++){
  const row=grid[i].map(header),idx=(...names)=>row.findIndex(h=>names.includes(h));
  const c={name:idx("employee","employeename","worker"),item:idx("itemxferd","itemnumber","item"),qty:idx("xferqty","quantity","qty","qtyxferd","quantitytransferred","xferquantity"),from:idx("frombin","sourcebin"),bin:idx("tobin","destinationbin"),time:idx("xfertime","transfertime","time"),date:idx("xferdate","transferdate","date","workdate"),site:idx("whse","warehouse","branch","site"),id:idx("transactionid","transferid","moveid")};
  if(c.name<0||c.item<0||c.bin<0)continue;
  if(c.name===0&&c.item===2&&c.from===7&&c.bin===9){
   // Chadwell's merged-cell export has labels offset from row values.
   cols={name:0,item:1,qty:3,from:5,bin:8,time:13,date:c.date===26?25:-1,site:c.site===29?27:-1,id:-1};
  }else{if(c.qty<0)continue;cols=c}
  index=i;break;
 }
 if(index<0)throw Error("Upload the Bin Transfer Productivity Detail Excel file with Employee, Item, Quantity and TOBIN columns, not the totals summary.");
 const moves=[];let skipped=0,other=0,undated=0,siteMissing=0;
 for(const r of grid.slice(index+1)){
  const name=clean(r[cols.name]),item=clean(r[cols.item]),bin=clean(r[cols.bin]),amount=qty(r[cols.qty]),site=clean(r[cols.site]);
  if(!name||/^(?:grand )?totals?\b|^employee$/i.test(name))continue;
  if(site&&!isOH01(site)){other++;continue}
  if(!item||!bin||amount===null){skipped++;continue}
  const rawDate=r[cols.date],date=day(rawDate)||(clean(rawDate)===""?day(confirmedDate):"");
  if(!date){undated++;continue}
  if(!site)siteMissing++;
  const from=clean(r[cols.from]),time=timeKey(r[cols.time]),id=clean(r[cols.id]);
  moves.push({name,item,bin,qty:amount,date,identity:id?"id:"+id:JSON.stringify([part(from),time])});
 }
 if(undated)throw Error(undated+" detail row(s) have no usable transfer date. Use a dated export or confirm the date below if this file covers one day.");
 if(!moves.length)throw Error("No usable OH01 detail rows found. Check the warehouse, destination, item and quantity.");
 return {moves,skipped,other,siteMissing};
}
// Resolve dates from the saved, unmodified line. The shared history normalizer
// can fill a missing line date from the parent (and hide its original timestamp).
function putawayRows(logs){
 const rows=[];
 for(const group of logs||[]){
  if(!group||group.active===false)continue;
  const nested=Array.isArray(group.lines)&&group.lines.length>0;
  const records=nested?group.lines:(group.itemNumber||group.item||group.sku)?[group]:[];
  for(const l of records){
   if(!l||l.active===false)continue;
   const site=clean(l.branch||l.site||l.warehouse||group.branch||group.site||group.warehouse);
   if(site&&!isOH01(site))continue;
   // Daily production is when the line was actually submitted in Ohio.
   // Never let a parent date override a line's timestamp or own date.
   const date=[l.submittedAt,l.createdAt,l.timestamp,l.workDate,l.submittedDate,l.completedDate,l.date,
    group.submittedAt,group.createdAt,group.workDate,group.completedDate,group.date,group.submittedDate].map(day).find(Boolean);
   const submittedValue=l.submittedAt||l.createdAt||l.timestamp||group.submittedAt||group.createdAt;
   const instant=submittedValue&&typeof submittedValue.toDate==="function"?submittedValue.toDate():submittedValue&&typeof submittedValue==="object"&&Number.isFinite(submittedValue.seconds)?new Date(submittedValue.seconds*1000):new Date(submittedValue||"");
   if(!date||date>day(new Date())||(Number.isFinite(instant.getTime())&&instant.getTime()>Date.now()))continue;
   const name=clean(l.employeeName||l.worker||l.employee||group.employeeName||group.employee||group.worker)||"Unknown";
   const item=clean(l.itemNumber||l.item||l.sku),bin=clean(l.binLocation||l.location||l.bin||l.slot),amount=qty(l.quantity??l.qty);
   const submitted=l.submittedAt||l.createdAt||l.timestamp||group.submittedAt||group.createdAt||"";
   const stamp=submitted&&typeof submitted.toMillis==="function"?submitted.toMillis():submitted&&typeof submitted==="object"&&Number.isFinite(submitted.seconds)?submitted.seconds*1000+(submitted.nanoseconds||0)/1e6:clean(submitted);
   rows.push({name,item,bin,qty:amount,date,identity:String(stamp)});
  }
 }
 return rows;
}
function buildNameLinks(binRows,putRows,options={}){
 const full=new Map(),candidates=new Map();
 const parts=name=>clean(name).split(" ");
 function remember(name,transfer=false){
  const words=parts(name),key=person(name);
  if(words.length<2||words.at(-1).replace(/\./g,"").length<2)return;
  if(transfer)full.set(key,clean(name));
  const first=person(words[0]);
  if(!candidates.has(first))candidates.set(first,new Set());
  candidates.get(first).add(key);
 }
 for(const row of binRows)remember(row.name,true);
 for(const row of putRows)remember(row.name);
 for(const name of options.roster||[])remember(name);
 const lookup=new Map();
 for(const row of putRows){
  const name=clean(row.name),key=person(name);
  if(!key||parts(name).length!==1||lookup.has(key))continue;
  const choices=candidates.get(key),maybe=choices?.size===1?[...choices][0]:null;
  const specified=options.manual&&Object.hasOwn(options.manual,key);
  const mapped=specified?person(options.manual[key]):maybe;
  lookup.set(key,{name,target:full.get(mapped)||"",automatic:!specified});
 }
 return {lookup,full};
}
function totals(binRows,putRows,start,end,options={}){
 const links=buildNameLinks(binRows,putRows,options);
 const used=new Set();
 const groups=new Map(),people=new Map();let incomplete=0,duplicates=0;
 for(const [source,rows] of [["bin",binRows],["put",putRows]])for(const r of rows){
  if(!r.date||r.date<start||r.date>end)continue;
  const short=person(r.name),match=source==="put"?links.lookup.get(short)?.target:"";
  if(match)used.add(short);
  const p=person(match||r.name);
  if(!people.has(p))people.set(p,{name:match||clean(r.name),bin:0,put:0,overlap:0,total:0});
  const complete=Boolean(part(r.item)&&part(r.bin)&&r.qty!==null);
  if(!complete){incomplete++;people.get(p)[source]++;continue}
  const key=JSON.stringify([p,r.date,part(r.item),part(r.bin),r.qty]);
  if(!groups.has(key))groups.set(key,{p,bin:new Set(),put:new Set()});
  const identities=groups.get(key)[source];
  if(identities.has(r.identity))duplicates++;
  identities.add(r.identity);
 }
 for(const {p,bin,put} of groups.values()){
  const row=people.get(p);
  row.bin+=bin.size;row.put+=put.size;row.overlap+=Math.min(bin.size,put.size);
 }
 for(const p of people.values())p.total=p.bin+p.put-p.overlap;
 return {people:[...people.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)),incomplete,duplicates,matchedNames:used.size,links};
}
const api={day,parseGrid,putawayRows,totals,buildNameLinks};
if(typeof module!=="undefined"&&module.exports)module.exports=api;
if(!root.document)return;
const doc=root.document,by=id=>doc.getElementById(id),panel=by("inventoryMovementTab");
if(!panel)return;
let imported=null,currentFile=null,busy=false,owner=null,manualDates=false,historyState="idle",generation=0,manualNames={},currentLinks=null;
const app=()=>typeof state!=="undefined"?state:null;
const esc=x=>String(x).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
by("movementStart").value=by("movementEnd").value=day(new Date());
function render(){
 const data=app(),uid=data?.user?.uid||null;
 if(owner!==uid){
  if(owner!==null){imported=null;currentFile=null;by("movementFile").value="";by("movementUploadStatus").textContent="Upload a bin-transfer detail report to get combined totals."}
  owner=uid;historyState="idle";manualDates=false;generation++;manualNames={};currentLinks=null;
  for(const id of ["movementAliasName","movementAliasTarget"])by(id).innerHTML="";
  by("movementAliasMessage").textContent="";
  if(uid){try{const saved=JSON.parse(root.localStorage.getItem("warehouseops.inventory-movement-name-links.v1."+uid)||"{}");if(saved&&typeof saved==="object"&&!Array.isArray(saved))manualNames=saved}catch{}}
 }
 if(!uid)return;
 const start=by("movementStart").value,end=by("movementEnd").value;
 const report=by("movementRows");
 if(!start||!end||end<start){report.innerHTML="";by("movementStatus").textContent="Choose a valid date range.";return}
 const rows=Array.isArray(data.putawayLogs)?data.putawayLogs:[];
 const putRows=putawayRows(rows);
 const dates=[...new Set(putRows.map(r=>r.date))].sort();
 const selectedPutRows=putRows.filter(r=>r.date>=start&&r.date<=end);
 const matchingCount=selectedPutRows.length;
 const roster=(Array.isArray(data.employees)?data.employees:[]).map(p=>typeof p==="string"?p:p?.name||p?.employeeName||p?.fullName||p?.worker||"");
 const selectedBinRows=(imported?.moves||[]).filter(r=>r.date>=start&&r.date<=end);
 const t=totals(selectedBinRows,selectedPutRows,start,end,{roster,manual:manualNames});
 currentLinks=t.links;renderLinkControls();
 const ready=historyState==="ready"||(historyState==="idle"&&putRows.length>0);
 const unavailable='<span aria-label="Putaway history not ready">—</span>';
 function value(n){return ready?String(n):unavailable}
 const all=t.people.reduce((a,p)=>({bin:a.bin+p.bin,put:a.put+p.put,overlap:a.overlap+p.overlap,total:a.total+p.total}),{bin:0,put:0,overlap:0,total:0});
 report.innerHTML=t.people.length?t.people.map(p=>"<tr><td>"+esc(p.name)+"</td><td>"+p.bin+"</td><td>"+value(p.put)+"</td><td>"+value(p.overlap)+"</td><td><strong>"+value(p.total)+"</strong></td></tr>").join("")+"<tr><th scope='row'>Team total</th><td>"+all.bin+"</td><td>"+value(all.put)+"</td><td>"+value(all.overlap)+"</td><td><strong>"+value(all.total)+"</strong></td></tr>":"<tr><td colspan='5'>"+(historyState==="loading"?"Loading putaway history…":"No matching records for these dates.")+"</td></tr>";
 const span=dates.length?(dates[0]===dates.at(-1)?dates[0]:dates[0]+" to "+dates.at(-1)):"";
 let note=historyState==="loading"?"Loading saved putaway history…"
  :historyState==="error"?"Couldn’t refresh saved putaway history. Use Refresh Putaway History to retry."
  :!putRows.length?"No dated putaway history is loaded for this account. Check the History tab or refresh."
  :!matchingCount?"No saved putaway lines match "+start+(start===end?"":" to "+end)+". Available putaway dates: "+span+"."
  :(imported?"Combined totals":"Putaways only")+" for "+start+(start===end?"":" to "+end)+" (Eastern time). "+matchingCount+" saved putaway line(s) in range before duplicate removal.";
 if(historyState==="ready"&&!putRows.length)note="No dated putaway lines found for this account. Check History or refresh.";
 if(imported&&(end<imported.first||start>imported.last))note+=" The uploaded bin-move dates are outside this range.";
 if(ready&&t.matchedNames)note+=" Matched "+t.matchedNames+" short name(s) to full names.";
 if(ready&&t.duplicates)note+=" "+t.duplicates+" repeated source row(s) skipped.";
 if(ready&&t.incomplete)note+=" "+t.incomplete+" putaway line(s) missing item/bin/quantity could not be checked for overlap.";
 by("movementStatus").textContent=note;
}
async function load(){
 if(busy||!app()?.user)return;
 const uid=app().user.uid,file=by("movementFile").files[0]||currentFile;
 if(!file){by("movementUploadStatus").textContent="Choose a Bin Transfer Productivity Detail Excel file first.";return}
 const status=by("movementUploadStatus");
 if(file.size>15*1024*1024){status.textContent="Choose an Excel file smaller than 15 MB.";return}
 busy=true;by("movementLoad").disabled=true;status.textContent="Reading detail report…";
 try{
  if(!root.XLSX)throw Error("The Excel reader did not load. Refresh this page and try again.");
  const wb=root.XLSX.read(await file.arrayBuffer(),{type:"array",cellDates:false});
  const preferred=wb.SheetNames.find(n=>header(n)==="rawreport")||wb.SheetNames.find(n=>header(n).includes("bintransferproductivitydetai"));
  const names=preferred?[preferred]:wb.SheetNames;
  let result,last;
  for(const n of names){try{result=parseGrid(root.XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,defval:"",blankrows:false,raw:true}),by("movementFileDate").value);break}catch(e){last=e}}
  if(!result)throw last||Error("No readable detail sheet found.");
  if(app()?.user?.uid!==uid)return;
  currentFile=file;imported=result;
  const dates=result.moves.map(r=>r.date).sort();
  result.first=dates[0];result.last=dates.at(-1);
  if(!manualDates){by("movementStart").value=result.first;by("movementEnd").value=result.last;}
  status.textContent="Loaded "+result.moves.length+" OH01 detail rows from "+file.name+" ("+result.first+(result.first===result.last?"":" to "+result.last)+"). "+(result.other?result.other+" other-warehouse row(s) ignored. ":"")+(result.skipped?result.skipped+" incomplete row(s) skipped. ":"")+(result.siteMissing?"Rows without a warehouse label are treated as OH01.":"");
  render();
 }catch(e){status.textContent=e.message+(imported?" The previous report is still displayed.":"")}
 finally{busy=false;by("movementLoad").disabled=false}
}
async function refresh(){
 render();
 if(!owner||historyState==="loading")return;
 const token=generation;
 if(app()?.isDemoMode){historyState="ready";render();return}
 historyState="loading";by("movementRefresh").disabled=true;render();
 try{
  if(typeof loadCollection!=="function")throw Error("History loader unavailable.");
  await loadCollection("putAwayLogs","putawayLogs");
  if(token===generation)historyState="ready";
 }catch(e){if(token===generation)historyState="error"}
 finally{if(token===generation){by("movementRefresh").disabled=false;render()}}
}
function renderLinkControls(){
 const section=by("movementAliasSection"),select=by("movementAliasName"),last=select.value;
 section.hidden=!currentLinks?.full.size||!currentLinks.lookup.size;
 if(section.hidden)return;
 const aliases=[...currentLinks.lookup].sort((a,b)=>a[1].name.localeCompare(b[1].name));
 select.innerHTML=aliases.map(([key,row])=>'<option value="'+esc(key)+'">'+esc(row.name)+'</option>').join("");
 select.value=currentLinks.lookup.has(last)?last:aliases[0][0];
 renderLinkTarget();
}
function renderLinkTarget(){
 if(!currentLinks)return;
 const key=by("movementAliasName").value,target=by("movementAliasTarget"),entry=currentLinks.lookup.get(key);
 if(!entry)return;
 const names=[...currentLinks.full].sort((a,b)=>a[1].localeCompare(b[1]));
 target.innerHTML='<option value="">Automatic matching</option><option value="!separate">Keep separate</option>'+names.map(([id,name])=>'<option value="'+esc(id)+'">'+esc(name)+'</option>').join("");
 const saved=Object.hasOwn(manualNames,key)?manualNames[key]:"";
 if(saved&&saved!=="!separate"&&!currentLinks.full.has(saved)){
  target.innerHTML+='<option value="'+esc(saved)+'">Saved match not in this upload</option>';
 }
 target.value=saved;
 by("movementAliasMessage").textContent=entry.target?"Currently counted under "+entry.target+".":"Currently kept separate.";
}
by("movementAliasName").addEventListener("change",renderLinkTarget);
by("movementAliasSave").addEventListener("click",()=>{
 const source=by("movementAliasName").value,target=by("movementAliasTarget").value;
 if(!owner||!currentLinks?.lookup.has(source)||target&&target!=="!separate"&&!currentLinks.full.has(target))return;
 const next=new Map(Object.entries(manualNames));
 if(target)next.set(source,target);else next.delete(source);
 manualNames=Object.fromEntries(next);
 let saved=true;
 try{root.localStorage.setItem("warehouseops.inventory-movement-name-links.v1."+owner,JSON.stringify(manualNames))}catch{saved=false}
 render();
 by("movementAliasMessage").textContent+=(saved?" Saved in this browser.":" Applied for this tab only.");
});
function onOpen(){render();if(panel.classList.contains("active")&&historyState==="idle")refresh()}
by("movementLoad").addEventListener("click",load);
by("movementRefresh").addEventListener("click",refresh);
by("movementToday")?.addEventListener("click",()=>{manualDates=true;by("movementStart").value=by("movementEnd").value=day(new Date());render();refresh()});
["movementStart","movementEnd"].forEach(id=>by(id).addEventListener("change",()=>{manualDates=true;render()}));
new MutationObserver(onOpen).observe(panel,{attributes:true,attributeFilter:["class"]});
if(root.auth&&typeof root.auth.onAuthStateChanged==="function")root.auth.onAuthStateChanged(()=>setTimeout(onOpen,0));
onOpen();
})(typeof window!=="undefined"?window:{});
