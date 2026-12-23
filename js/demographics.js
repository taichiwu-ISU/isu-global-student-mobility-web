(function(){
"use strict";
const D=window.DEMOGRAPHICS_DATA.countries,$=id=>document.getElementById(id),ids=Object.keys(D);
let lang="zh-Hant";try{lang=localStorage.getItem("student_mobility_language")==="en"?"en":"zh-Hant"}catch{}
const tr=(zh,en)=>lang==="en"?en:zh;const name=c=>D[c][lang==="en"?"en":"zh"];const F=new Intl.NumberFormat("en-US");const num=v=>v==null?"—":F.format(Math.round(v));const decimal=(v,d=1)=>v==null?"—":Number(v).toFixed(d);
const sum=a=>a.reduce((q,v)=>q+v,0), age=r=>r.p.map(a=>sum(a)), total=r=>sum(age(r)), youth=r=>age(r)[3], pct=r=>sum(age(r).slice(0,3))/total(r)*100, ratio=r=>youth(r)?age(r)[0]/youth(r):null;
const years=c=>Object.keys(D[c].years).map(Number).sort((a,b)=>a-b);
const sharedYears=(a,b)=>years(a).filter(y=>D[b].years[y]);
const record=(c,y)=>D[c].years[y];
const tw=c=>D[c].tw["2025"]?.[0]??null;
const prioritized=["MYS-DOSM","MYS-CHN","IDN","IDN-CHN","VNM","PHL","IND","THA","MMR","KHM","MNG","NPL","BGD","JPN","KOR","HKG","MAC","TWN","MYS"];
const groups=Array.from({length:18},(_,i)=>i===17?"85+":i*5+"–"+(i*5+4));
const charts=[echarts.init($("pyramidA")),echarts.init($("pyramidB")),echarts.init($("trend"))];
const colors=["#1465cf","#dc7f43"];
function option(el,value,label){const o=document.createElement("option");o.value=value;o.textContent=label;el.append(o);return o}
function makeSelect(el,selected){
 el.replaceChildren();const used=prioritized.filter(c=>D[c]);const other=ids.filter(c=>!used.includes(c)).sort((a,b)=>name(a).localeCompare(name(b),lang));
 const g=document.createElement("optgroup");g.label=tr("重點市場","Priority markets");for(const c of used)option(g,c,name(c));el.append(g);
 const h=document.createElement("optgroup");h.label=tr("其他國家／地區","Other countries & areas");for(const c of other)option(h,c,name(c));el.append(h);el.value=selected;
}
function yearOptions(preferred=+$("year").value||2025){const list=sharedYears($("marketA").value,$("marketB").value);$("year").replaceChildren();for(const y of list)option($("year"),y,String(y));$("year").value=list.includes(preferred)?preferred:list.reduce((a,b)=>Math.abs(a-preferred)<Math.abs(b-preferred)?a:b,list[0]);}
function cssvar(v){return getComputedStyle(document.documentElement).getPropertyValue(v).trim()}
function source(r,y){return r.s==="dosm"?tr("DOSM 官方人口估計","DOSM population estimates")+(r.b==null?tr("｜此年出生率未提供"," · Birth rate unavailable"):""):r.s==="bps2010"?tr("2010 普查｜Ananta 等（2015）表 5.29；非現況","2010 census · Ananta et al. (2015), Table 5.29; historical only"):y>=2024?tr("UN WPP 2024｜中位情境推估","UN WPP 2024 · medium projection"):tr("UN WPP 2024｜人口估計","UN WPP 2024 · estimate")}
const countryCode=c=>c.startsWith("MYS-")?"MYS":c.startsWith("IDN-")?"IDN":c;
const context=c=>window.MARKET_CONTEXT[countryCode(c)]||{};
function localLanguage(k){
 const code=k.replaceAll("_","-");
 const aliases={"zh":tr("中文","Chinese"),"zh-Hant":tr("中文（繁體）","Chinese (Traditional)"),"zh-Hans":tr("中文（簡體）","Chinese (Simplified)"),"ss":tr("史瓦帝語","Swati"),"gil":tr("吉里巴斯語","Gilbertese"),"dz":tr("宗喀語","Dzongkha"),"tet":tr("德頓語","Tetum"),"na":tr("諾魯語","Nauruan")};
 if(aliases[code])return aliases[code];
 try{const dn=new Intl.DisplayNames([lang==="en"?"en":"zh-Hant"],{type:"language"});return dn.of(code)||code}catch{return code}
}
function langNames(c){
 const l=context(c).languages||[];
 return l.map(([k,status])=>{
  let v=countryCode(c)==="SGP"&&k.startsWith("zh")?tr("華語（普通話）","Mandarin"):localLanguage(k);
  return v+(status==="de_facto_official"?tr("（事實上官方）"," (de facto)"):"")
 });
}
function langLabel(c){return langNames(c).join(tr("、",", "))||"—"}
const contextVal=(c,k)=>context(c)[k]?.[1]??null;
function contextText(c,k){let q=context(c)[k];if(!q)return "—";return (k==="ter"?decimal(q[1])+"%":k==="gdp"?"US$ "+num(q[1]):"Int$ "+num(q[1]))+" · "+q[0]}
function renderContext(slot,c){
 const el=$("context"+slot);el.replaceChildren();
 const title=document.createElement("h4");title.textContent=tr("招生市場條件（全國；最新可用）","Market conditions (national; latest available)");el.append(title);
 if(c==="MYS-CHN"||c==="IDN-CHN"){const n=document.createElement("p");n.className="context-note";n.textContent=tr("下列為該國整體，非華裔專屬數值。","National context, not Chinese subgroup metrics.");el.append(n)}
 const d=document.createElement("div");d.className="context-grid";
 for(const [label,value] of [[tr("高等教育毛就學率","Tertiary gross enrollment"),contextText(c,"ter")],[tr("人均 GDP｜名目美元","GDP per capita · nominal USD"),contextText(c,"gdp")],[tr("人均 GDP｜購買力平價","GDP per capita · PPP"),contextText(c,"ppp")],[tr("官方／通用行政語言（全列）","Official / de facto languages (all)"),langNames(c).map((v,i)=>(i+1)+". "+v).join("\n")||"—"]]){let box=document.createElement("div"),l=document.createElement("span"),v=document.createElement("strong");l.textContent=label;v.textContent=value;box.append(l,v);if(label===tr("官方／通用行政語言（全列）","Official / de facto languages (all)")){v.className="language-list";const regs=context(c).regionalLanguages||[];if(regs.length){const details=document.createElement("details"),summary=document.createElement("summary"),list=document.createElement("div");summary.textContent=tr("地區官方語言","Regionally official languages")+" ("+regs.length+")";list.textContent=regs.map(localLanguage).join(tr("、",", "));details.append(summary,list);box.append(details);details.addEventListener("toggle",()=>requestAnimationFrame(()=>charts.forEach(q=>q.resize())));}}d.append(box)}el.append(d);
 const note=document.createElement("p");note.className="context-note";note.textContent=tr("毛就學率非高中升大學比例；GDP/PPP 非家庭可負擔學費。","Gross enrollment is not admission probability; GDP/PPP are not household budgets.");el.append(note);
}

// Official results override only the matching population and calendar year.
const localFertility = {"TWN":{"2025":0.695},"MYS-DOSM":{"2010":2.14,"2011":2.17,"2012":2.19,"2013":2.02,"2014":2.07,"2015":2.0,"2016":1.92,"2017":1.89,"2018":1.84,"2019":1.78,"2020":1.71,"2021":1.7,"2022":1.63,"2023":1.73,"2024":1.6,"2025":1.5},"MYS-CHN":{"2024":0.9,"2025":0.7}};
function fertilityText(c,r,y){
 const reported=localFertility[c]?.[y];
 const value=reported??r?.f;
 if(!Number.isFinite(value))return tr("—（無資料）","— (no data)");
 const digits=c==="TWN"&&reported!=null?3:c.startsWith("MYS-")&&reported!=null?Math.max(1,String(value).split(".")[1]?.length??0):2;
 const label=reported!=null?c==="TWN"?tr("官方實績","official result"):"DOSM":y>=2024?tr("聯合國推估","UN projection"):tr("聯合國估計","UN estimate");
 return decimal(value,digits)+tr(" 個／每位女性"," children per woman")+" · "+label;
}
function renderKpis(slot,c,r,y){
 renderContext(slot,c);
 $("name"+slot).textContent=name(c)+" · "+y;$("source"+slot).textContent=source(r,y);
 const metrics=[[tr("人口總數","Total population"),num(total(r))],[tr("15–19 歲人口","Age 15–19"),num(youth(r))],[tr("0–14 歲占比","Age 0–14 share"),decimal(pct(r))+"%"],[tr("年齡中位數","Median age"),r.m==null?"—":decimal(r.m)+(r.s==="un"?"":"*")],[tr("粗出生率","Crude birth rate"),r.b==null?"—":decimal(r.b)+"‰"],[tr("年度出生人數","Annual births"),num(r.births)]];
 const el=$("kpis"+slot);el.replaceChildren();for(const [label,value] of metrics){const card=document.createElement("div"),l=document.createElement("span"),v=document.createElement("strong");l.textContent=label;v.textContent=value;card.append(l,v);
 if(label===tr("粗出生率","Crude birth rate")){
  const note=document.createElement("span"),fertility=document.createElement("span");
  note.textContent=tr("每千人一年出生幾人","Births per 1,000 people in a year");
  fertility.className="demo-fertility";
  fertility.textContent=tr("總生育率：","Total fertility rate: ")+fertilityText(c,r,y);
  card.append(note,fertility);
 }
 el.append(card)}
}
function pyramid(i,r,limit){
 const color=cssvar("--text-secondary"),line=cssvar("--border-color"),den=total(r),male=tr("男性","Male"),female=tr("女性","Female");
 charts[i].setOption({animation:false,textStyle:{color},grid:{top:42,bottom:35,left:50,right:25},legend:{data:[male,female],textStyle:{color},top:4},tooltip:{trigger:"axis",axisPointer:{type:"shadow"},formatter:ps=>{let k=ps[0].dataIndex;return groups[k]+"<br>"+ps.map(p=>p.marker+p.seriesName+"： "+num(r.p[k][p.seriesIndex])+" ("+Math.abs(p.value).toFixed(2)+"%)").join("<br>")}},xAxis:{type:"value",min:-limit,max:limit,axisLabel:{color,formatter:v=>Math.abs(v)+"%"},splitLine:{lineStyle:{color:line}}},yAxis:{type:"category",data:groups,axisLabel:{color,fontSize:11},axisTick:{show:false},axisLine:{show:false}},series:[{name:male,type:"bar",stack:"pop",data:r.p.map(a=>-a[0]/den*100),itemStyle:{color:colors[0]},barMaxWidth:20},{name:female,type:"bar",stack:"pop",data:r.p.map(a=>a[1]/den*100),itemStyle:{color:colors[1]},barMaxWidth:20}]},{notMerge:true});
}
function insight(c,r){
 let x=ratio(r);return name(c)+"："+tr("0–4 歲人口為 15–19 歲人口的 ","Population ages 0–4 is ")+decimal(x*100,0)+"%"+tr(x<0.85?"，較年幼世代明顯縮小。":x>1.15?"，較年幼世代量體較大。":"，兩個世代量體接近。",x<.85?" of ages 15–19; the younger cohort is much smaller.":x>1.15?" of ages 15–19; the younger cohort is larger.":" of ages 15–19; the cohorts are similar in size.");
}
function renderTrend(a,b){
 const metric=$("metric").value, val=r=>metric==="youth"?youth(r):r[metric];const all=Array.from(new Set([...years(a),...years(b)])).sort((x,y)=>x-y);
 const line=cssvar("--border-color"),color=cssvar("--text-secondary");
 const latest=c=>years(c).at(-1);
 $("trendNote").textContent=tr("UN 2024 起為推估；DOSM 與印尼華裔不補外推。各系列各自可得年度：","UN values from 2024 are projections; no extrapolation for DOSM or Indonesian Chinese. Last available years: ")+name(a)+" "+latest(a)+" / "+name(b)+" "+latest(b);
 charts[2].setOption({animation:false,textStyle:{color},color:colors,legend:{top:2,textStyle:{color}},grid:{left:75,right:25,top:42,bottom:35},tooltip:{trigger:"axis",valueFormatter:v=>metric==="youth"||metric==="births"?num(v):decimal(v)},xAxis:{type:"category",data:all,axisLabel:{color,interval:Math.max(0,Math.floor(all.length/10)-1)},axisLine:{lineStyle:{color:line}}},yAxis:{type:"value",axisLabel:{color,formatter:v=>v>=1e6?(v/1e6).toFixed(1)+"M":v>=1000?(v/1000)+"k":v},splitLine:{lineStyle:{color:line}}},series:[a,b].map(c=>({name:name(c),type:"line",showSymbol:true,symbolSize:5,connectNulls:false,data:all.map(y=>record(c,y)?val(record(c,y))??null:null)}))},{notMerge:true});
}
function renderTable(y){
 const keys=ids.filter(c=>c!=="MYS"&&(tw(c)!=null||["MYS-CHN","IDN-CHN"].includes(c)));
 const data=keys.map(c=>{const r=record(c,y);return {c,r,tw:tw(c),y15:r?youth(r):null,pct:r?pct(r):null,median:r?.m??null,ter:contextVal(c,"ter"),gdp:contextVal(c,"gdp"),ppp:contextVal(c,"ppp")}});
 const sort=$("sort").value;data.sort((a,b)=>{let u=a[sort],v=b[sort];if(u==null)return v==null?0:1;if(v==null)return -1;return sort==="median"?u-v:v-u});
 const body=$("markets");body.replaceChildren();for(const v of data){const row=document.createElement("tr"),td=document.createElement("td"),btn=document.createElement("button");btn.type="button";btn.textContent=name(v.c);btn.addEventListener("click",()=>{$("marketA").value=v.c;if(v.c==="IDN-CHN")$("marketB").value="IDN";yearOptions(y);render();document.querySelector(".demo-controls").scrollIntoView({behavior:"smooth"});});td.append(btn);row.append(td);const r=v.r;for(const x of [num(v.y15),r?decimal(v.pct)+"%":"—",decimal(v.median),r?.b==null?"—":decimal(r.b)+"‰",r?decimal(ratio(r),2):"—",num(v.tw),contextText(v.c,"ter"),contextText(v.c,"gdp"),contextText(v.c,"ppp"),langLabel(v.c)+(v.c.includes("-")?tr("（全國）"," (national)"):"")]){const t=document.createElement("td");t.textContent=x;if(row.children.length===4&&r){const f=document.createElement("span");f.className="demo-fertility";f.textContent=fertilityText(v.c,r,y);t.append(f)}row.append(t)}body.append(row)}
}
function render(){
 let a=$("marketA").value,b=$("marketB").value,y=+$("year").value,r=record(a,y),s=record(b,y);
 if(!r||!s)return;
 renderKpis("A",a,r,y);renderKpis("B",b,s,y);
 const max=Math.max(...[r,s].flatMap(q=>q.p.flat().map(n=>100*n/total(q))));const limit=Math.max(2,Math.ceil(max/2)*2);
 pyramid(0,r,limit);pyramid(1,s,limit);
 $("insight").replaceChildren();for(const [c,q] of [[a,r],[b,s]]){const p=document.createElement("p");p.textContent=insight(c,q);$("insight").append(p)}
 renderTrend(a,b);renderTable(y);
}
const zh=new Map(Array.from(document.querySelectorAll("[data-en]")).map(el=>[el,el.textContent]));
function translate(){document.documentElement.lang=lang;for(const [el,z] of zh)el.textContent=lang==="en"?el.dataset.en:z;const a=$("marketA").value,b=$("marketB").value;makeSelect($("marketA"),a);makeSelect($("marketB"),b);render()}
$("lang").value=lang;makeSelect($("marketA"),"MYS-DOSM");makeSelect($("marketB"),"MYS-CHN");yearOptions(2025);translate();
$("lang").addEventListener("change",()=>{lang=$("lang").value;try{localStorage.setItem("student_mobility_language",lang)}catch{};translate()});
for(const k of ["marketA","marketB"])$(k).addEventListener("change",()=>{yearOptions();render()});
for(const k of ["year","metric","sort"])$(k).addEventListener("change",render);
function preset(a,b,y=2025){$("marketA").value=a;$("marketB").value=b;yearOptions(y);render()}
$("presetMy").onclick=()=>preset("MYS-DOSM","MYS-CHN");$("presetAsia").onclick=()=>preset("VNM","IDN");$("presetIndia").onclick=()=>preset("IND","PHL");$("presetID").onclick=()=>preset("IDN","IDN-CHN",2010);
$("theme").onclick=()=>{const dark=document.documentElement.dataset.theme!=="dark";document.documentElement.dataset.theme=dark?"dark":"light";$("theme").textContent=dark?tr("淺色模式","Light mode"):tr("深色模式","Dark mode");render()};
const ro=new ResizeObserver(()=>charts.forEach(c=>c.resize()));["pyramidA","pyramidB","trend"].forEach(id=>ro.observe($(id)));window.addEventListener("resize",()=>charts.forEach(c=>c.resize()));
})();