// SIRE benchmark dashboard: headline cards, donut charts with side legends, chapter bars
// and the observation list. Tap a slice, legend row, bar or CVIQ code to filter.
import React, { useMemo, useState } from 'react';
import { Text, View, TextInput, Pressable, ScrollView, Platform } from 'react-native';
import Svg, { Circle, Text as SvgText } from 'react-native-svg';
import { Icon, type IconName } from '@/components/icons';
import { colors, mono } from '@/lib/theme';
import { toSire, useBenchmarkData, type SireRow } from '@/lib/benchmark-data';
import { BenchmarkState } from '@/components/BenchmarkState';

const labels = ['Vessel segment','Question type','Chapter','CVIQ question','Response tool','SOC','NOC'];
// Buckets left out of a chart's distribution (records stay in the list).
const hiddenInChart: Record<number,string[]> = {1:['Not specified'],4:['PMS']};
const mainFilters=[0,2,4];
const moreFilters=[3,5,6];
const PAGE=20;
const SANS="system-ui, -apple-system, Segoe UI, sans-serif";
const numSort=(x:string,y:string)=>{const a=x.split('.').map(Number),b=y.split('.').map(Number);for(let k=0;k<Math.max(a.length,b.length);k++){const d=(a[k]??-1)-(b[k]??-1);if(d)return d;}return 0;};
const optionsFor=(sireRows:SireRow[],i:number)=>{const s=new Set(sireRows.map(r=>r.fields[i]));(hiddenInChart[i]||[]).forEach(v=>s.delete(v));const a=[...s];return i===2||i===3?a.sort(numSort):a.sort((x,y)=>x==='Not specified'?1:y==='Not specified'?-1:x.localeCompare(y));};
const orderRows=(sireRows:SireRow[])=>[...sireRows].sort((a,b)=>numSort(a.fields[3],b.fields[3]));
const pal=()=>[colors.navy,colors.teal,colors.brass,colors.violet,colors.orange,colors.faint];
const card={backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:12,padding:18};
const pct=(n:number,d:number)=>d?Math.round(n/d*100):0;

function Stat({icon,tint,label,value,note,code}:{icon:IconName;tint:string;label:string;value:string;note:string;code?:boolean}) {
 return <View style={[card,{flexGrow:1,flexBasis:220,flexDirection:'row',alignItems:'center',gap:14,paddingVertical:14,paddingHorizontal:16}]}>
  <View style={{width:40,height:40,borderRadius:10,backgroundColor:colors.surfaceAlt,alignItems:'center',justifyContent:'center'}}><Icon name={icon} size={19} color={tint}/></View>
  <View style={{flex:1,minWidth:0,gap:1}}>
   <Text style={{color:colors.muted,fontSize:12,fontWeight:'600'}}>{label}</Text>
   <Text style={{color:colors.ink,fontSize:22,fontWeight:'800',letterSpacing:code?0:-0.4,fontFamily:code?mono.bold:undefined}}>{value}</Text>
   <Text numberOfLines={1} style={{color:colors.faint,fontSize:12}}>{note}</Text>
  </View>
 </View>;
}

function Donut({title,note,data,selected,onSelect}:{title:string;note:string;data:[string,number][];selected?:string;onSelect:(v:string)=>void}) {
 const sum=data.reduce((s,x)=>s+x[1],0); const p=pal();
 const S=116,R=46,W=14,c=2*Math.PI*R; let offset=0;
 // One press target over the ring; the slice is found from the angle of the press.
 const pick=(e:any)=>{const x=(e.nativeEvent.locationX??e.nativeEvent.offsetX)-S/2,y=(e.nativeEvent.locationY??e.nativeEvent.offsetY)-S/2;const d=Math.hypot(x,y);if(!sum||d<R-W/2-4||d>R+W/2+4)return;let a=Math.atan2(x,-y);if(a<0)a+=2*Math.PI;let acc=0;for(const [v,n] of data){acc+=n/sum*2*Math.PI;if(a<=acc){onSelect(v);return;}}};
 return <View style={[card,{flexGrow:1,flexBasis:320,gap:16}]}>
  <View style={{gap:2}}>
   <Text style={{color:colors.ink,fontSize:16,fontWeight:'700'}}>{title}</Text>
   <Text style={{color:colors.muted,fontSize:12.5}}>{note}</Text>
  </View>
  <View style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:16}}>
   <Pressable accessible={false} onPress={pick} style={{width:S,height:S,alignSelf:'center'}}>
    <Svg width={S} height={S} viewBox={`0 0 ${S} ${S}`} pointerEvents="none">
     <Circle cx={S/2} cy={S/2} r={R} stroke={colors.surfaceAlt} strokeWidth={W} fill="none"/>
     {data.map(([v,n],i)=>{const len=sum?n/sum*c:0;const gap=data.length>1?2.5:0;const start=offset;offset+=len;return <Circle key={v} cx={S/2} cy={S/2} r={R} fill="none" stroke={p[i%p.length]} strokeOpacity={selected&&selected!==v?0.25:1} strokeWidth={selected===v?W+4:W} strokeDasharray={[Math.max(0,len-gap),c-Math.max(0,len-gap)]} strokeDashoffset={-start} transform={`rotate(-90 ${S/2} ${S/2})`}/>;})}
     <SvgText x={S/2} y={S/2+3} fill={colors.ink} fontSize={20} fontWeight="800" fontFamily={SANS} textAnchor="middle">{sum.toLocaleString()}</SvgText>
     <SvgText x={S/2} y={S/2+18} fill={colors.muted} fontSize={10} fontFamily={SANS} textAnchor="middle">observations</SvgText>
    </Svg>
   </Pressable>
   <View style={{flex:1,minWidth:160,gap:2}}>
    {data.map(([v,n],i)=>{const on=selected===v;return <Pressable key={v} accessibilityRole="button" accessibilityState={{selected:on}} accessibilityLabel={`${title}: ${v}, ${n}`} onPress={()=>onSelect(v)} style={({hovered}:any)=>({gap:5,paddingVertical:6,paddingHorizontal:6,borderRadius:8,backgroundColor:on?colors.infoBg:hovered?colors.surfaceAlt:'transparent',opacity:selected&&!on?0.55:1})}>
     <View style={{flexDirection:'row',alignItems:'center',gap:7}}>
      <View style={{width:8,height:8,borderRadius:3,backgroundColor:p[i%p.length]}}/>
      <Text style={{flex:1,color:colors.ink,fontWeight:on?'700':'500',fontSize:13}}>{v}</Text>
      <Text style={{color:colors.ink,fontSize:13,fontWeight:'700'}}>{n}<Text style={{color:colors.muted,fontSize:11.5,fontWeight:'400'}}>  {pct(n,sum)}%</Text></Text>
     </View>
     <View style={{height:3,borderRadius:2,backgroundColor:colors.surfaceAlt,marginLeft:15}}><View style={{width:`${sum?n/sum*100:0}%`,height:3,borderRadius:2,backgroundColor:p[i%p.length]}}/></View>
    </Pressable>;})}
   </View>
  </View>
 </View>;
}

function Chip({text,tint}:{text:string;tint?:string}) {
 return <View style={{flexDirection:'row',alignItems:'center',gap:6,paddingHorizontal:8,paddingVertical:3,borderRadius:6,backgroundColor:colors.surfaceAlt}}>
  {tint?<View style={{width:6,height:6,borderRadius:3,backgroundColor:tint}}/>:null}
  <Text numberOfLines={1} style={{color:colors.muted,fontSize:12,fontWeight:'500',maxWidth:260}}>{text}</Text>
 </View>;
}

/** Loads the SIRE data from the report folder (benchmark-reports/SIRE), then draws the dashboard. */
export function SireBenchmark() {
 const {data,error,loading,reload}=useBenchmarkData('SIRE',toSire);
 if(!data) return <BenchmarkState loading={loading} error={error} onRetry={reload}/>;
 return <SireDashboard sireRows={data}/>;
}

function SireDashboard({sireRows}:{sireRows:SireRow[]}) {
 const ordered=useMemo(()=>orderRows(sireRows),[sireRows]);
 const filterOptions=(i:number)=>optionsFor(sireRows,i);
 const [filters,setFilters]=useState<Record<number,string>>({});
 const [query,setQuery]=useState('');
 const [page,setPage]=useState(0);
 const [openField,setOpenField]=useState<number|null>(null);
 const [showMore,setShowMore]=useState(false);
 const [expanded,setExpanded]=useState<Record<string,boolean>>({});
 const [barW,setBarW]=useState(1200);
 const wide=barW>=980, phone=barW<520;
 // Rows matching the search and every filter except the one at index `skip` (charts ignore their own filter).
 const match=(skip:number)=>{const q=query.toLowerCase();return ordered.filter(r=>Object.entries(filters).every(([i,v])=>Number(i)===skip||r.fields[Number(i)]===v)&&(!q||[...r.fields,r.observation].join(' ').toLowerCase().includes(q)));};
 const rows=useMemo(()=>match(-1),[filters,query,ordered]);
 const total=rows.length;
 const group=(i:number)=>{const m=new Map<string,number>();rows.forEach(r=>m.set(r.fields[i],(m.get(r.fields[i])||0)+1));return [...m.entries()].sort((a,b)=>b[1]-a[1]);};
 // A chart shows every value of its field (selected one highlighted), counted under the other filters.
 const chartData=(i:number)=>{const m=new Map<string,number>();match(i).forEach(r=>m.set(r.fields[i],(m.get(r.fields[i])||0)+1));return [...m.entries()].sort((a,b)=>b[1]-a[1]).filter(([v])=>!(hiddenInChart[i]||[]).includes(v));};
 const choose=(i:number,v:string)=>{setFilters(old=>{const next={...old};if(next[i]===v)delete next[i];else next[i]=v;return next;});setPage(0);};
 const segs=chartData(0), tools=chartData(4);
 const segCount=group(0).length;
 const chapters=chartData(2).sort((a,b)=>numSort(a[0],b[0]));
 const chMax=Math.max(1,...chapters.map(x=>x[1]));
 const topCh=[...chapters].sort((a,b)=>b[1]-a[1])[0];
 const topQ=group(3)[0];
 const pages=Math.max(1,Math.ceil(total/PAGE));
 const shown=rows.slice(page*PAGE,page*PAGE+PAGE);
 const colorOf=(i:number,v:string)=>{const d=chartData(i);const k=d.findIndex(x=>x[0]===v);return k<0?undefined:pal()[k%pal().length];};
 const pagerBtn=(label:string,disabled:boolean,onPress:()=>void)=><Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({hovered}:any)=>({height:38,paddingHorizontal:14,justifyContent:'center',borderRadius:8,borderWidth:1,borderColor:colors.line,backgroundColor:hovered&&!disabled?colors.surfaceAlt:'transparent'})}><Text style={{color:disabled?colors.faint:colors.ink,fontSize:13.5,fontWeight:'600'}}>{label}</Text></Pressable>;
 const resetBtn=(()=>{const active=Object.keys(filters).length>0||query!=='';return <Pressable accessibilityRole="button" accessibilityElementsHidden={!active} importantForAccessibility={active?'auto':'no-hide-descendants'} disabled={!active} onPress={()=>{setFilters({});setQuery('');setPage(0);setOpenField(null);}} style={{width:wide?72:52,paddingVertical:10,alignItems:'center',opacity:active?1:0}}><Text style={{color:colors.navy,fontSize:14}}>{wide?'Reset all':'Reset'}</Text></Pressable>;})();
 return <View style={{gap:16}}>
 <View onLayout={(e:any)=>setBarW(e.nativeEvent.layout.width)} style={{gap:10,zIndex:30}}>{openField!==null&&<Pressable accessible={false} onPress={()=>setOpenField(null)} style={{position:Platform.OS==='web'?'fixed':'absolute',top:-2000,left:-2000,right:-2000,bottom:-2000,zIndex:40,cursor:'default'} as any}/>}<View style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8,zIndex:50}}><View style={{flexDirection:'row',alignItems:'center',gap:8,flexGrow:1,flexBasis:wide?200:0,height:40,paddingHorizontal:12,borderWidth:1,borderColor:colors.line,borderRadius:8,backgroundColor:colors.surface}}><Icon name="search" size={16} color={colors.muted}/><TextInput accessibilityLabel="Search observations" placeholder="Search observations, CVIQ, chapter..." placeholderTextColor={colors.muted} value={query} onChangeText={(v:string)=>{setQuery(v);setPage(0);}} style={{flex:1,height:'100%',color:colors.ink,fontSize:14,outlineStyle:'none'} as any}/>{query!==''&&<Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={()=>{setQuery('');setPage(0);}}><Icon name="close" size={16} color={colors.muted}/></Pressable>}</View>{wide?null:resetBtn}{wide?null:<View style={{flexBasis:'100%',height:0}}/>}{(showMore?[...mainFilters,...moreFilters]:mainFilters).map(i=>{const v=filters[i];const open=openField===i;return <View key={i} style={wide?{width:156,zIndex:open?60:1}:{flexGrow:1,flexBasis:phone?'40%':moreFilters.includes(i)?'30%':0,minWidth:0,zIndex:open?60:1}}><View style={{height:40,flexDirection:'row',alignItems:'center',borderRadius:8,borderWidth:1,borderColor:v||open?colors.navy:colors.line,backgroundColor:v?colors.infoBg:colors.surface}}><Pressable accessibilityRole="button" accessibilityLabel={`${labels[i]} filter${v?`: ${v}`:''}`} accessibilityState={{expanded:open}} onPress={()=>setOpenField(open?null:i)} style={{flex:1,height:'100%',flexDirection:'row',alignItems:'center',gap:8,paddingLeft:12,paddingRight:v?4:12}}><Text numberOfLines={1} style={{flex:1,color:v?colors.navy:colors.ink,fontSize:14,fontWeight:v?'700':'500'}}>{v?(i===2?`Chapter ${v}`:i===3?`CVIQ ${v}`:v):labels[i]}</Text>{v?null:<View style={{transform:[{rotate:open?'-90deg':'90deg'}]}}><Icon name="chevron" size={14} color={colors.muted}/></View>}</Pressable>{v?<Pressable accessibilityRole="button" accessibilityLabel={`Clear ${labels[i]}`} onPress={()=>{choose(i,v);setOpenField(null);}} style={{height:'100%',paddingHorizontal:10,justifyContent:'center'}}><Icon name="close" size={13} color={colors.navy}/></Pressable>:null}</View>{open&&<View style={{position:'absolute',top:46,left:0,width:wide?280:240,zIndex:60,borderWidth:1,borderColor:colors.line,borderRadius:10,backgroundColor:colors.surface,overflow:'hidden',boxShadow:'0 12px 32px rgba(0,0,0,0.35)'} as any}><Text style={{color:colors.muted,fontSize:12,fontWeight:'700',paddingHorizontal:12,paddingTop:10,paddingBottom:4}}>{labels[i]}</Text><ScrollView style={{maxHeight:280}} nestedScrollEnabled>{['All',...filterOptions(i)].map(o=>{const sel=o==='All'?filters[i]===undefined:filters[i]===o;return <Pressable key={o} accessibilityRole="button" accessibilityState={{selected:sel}} onPress={()=>{setFilters(old=>{const next={...old};if(o==='All')delete next[i];else next[i]=o;return next;});setPage(0);setOpenField(null);}} style={({hovered}:any)=>({paddingVertical:9,paddingHorizontal:12,backgroundColor:sel?colors.infoBg:hovered?colors.surfaceAlt:'transparent'})}><Text style={{color:sel?colors.navy:colors.ink,fontWeight:sel?'700':'400',fontSize:14}}>{i===2&&o!=='All'?`Chapter ${o}`:o}</Text></Pressable>;})}</ScrollView></View>}</View>;})}{(()=>{const n=moreFilters.filter(i=>filters[i]!==undefined).length;return <Pressable accessibilityRole="button" accessibilityState={{expanded:showMore}} onPress={()=>{setShowMore(s=>!s);if(showMore&&openField!==null&&moreFilters.includes(openField))setOpenField(null);}} accessibilityLabel={showMore?'Fewer filters':'More filters'} style={[{height:40,width:wide?140:44,flexDirection:'row' as const,alignItems:'center' as const,justifyContent:'center' as const,gap:8,paddingHorizontal:12,borderRadius:8,borderWidth:1},{borderColor:showMore||n?colors.navy:colors.line,backgroundColor:colors.surface}]}><Icon name="services" size={16} color={colors.ink}/>{wide?<Text style={{color:colors.ink,fontSize:14,fontWeight:'500'}}>{showMore?'Fewer filters':'More filters'}{n?` (${n})`:''}</Text>:n?<View style={{position:'absolute',top:4,right:4,minWidth:16,height:16,borderRadius:8,backgroundColor:colors.navy,alignItems:'center',justifyContent:'center'}}><Text style={{color:colors.surface,fontSize:10,fontWeight:'800'}}>{n}</Text></View>:null}</Pressable>;})()}{wide?resetBtn:null}</View></View>

 <View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>
  <Stat icon="docs" tint={colors.navy} label="Observations" value={total.toLocaleString()} note={`${segCount} vessel segment${segCount===1?'':'s'}`}/>
   <Stat icon="table" tint={colors.brass} label="CVIQ questions" value={String(group(3).length)} note="with observations"/>
  <Stat icon="search" tint={colors.violet} label="Most cited question" value={topQ?topQ[0]:'—'} code note={topQ?`${topQ[1]} obs · ${pct(topQ[1],total)}% of total`:'—'}/>
 </View>

 <View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>
  <Donut title="Vessel segment" note="Where observations were raised" data={segs} selected={filters[0]} onSelect={v=>choose(0,v)}/>
  <Donut title="Response tool" note="How the finding was evidenced" data={tools} selected={filters[4]} onSelect={v=>choose(4,v)}/>
 </View>

 <View style={[card,{gap:18}]}>
  <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',alignItems:'flex-end',gap:8}}>
   <View style={{gap:2}}><Text style={{color:colors.ink,fontSize:16,fontWeight:'700'}}>Observations by chapter</Text><Text style={{color:colors.muted,fontSize:12.5}}>SIRE 2.0 chapters · tap a bar to filter</Text></View>
   {filters[2]?<Pressable onPress={()=>choose(2,filters[2])}><Text style={{color:colors.navy,fontSize:13,fontWeight:'600'}}>Clear chapter</Text></Pressable>:null}
  </View>
  <View style={{flexDirection:'row',alignItems:'flex-end',gap:10,height:190,paddingTop:22,borderBottomWidth:1,borderColor:colors.line}}>
   {chapters.map(([ch,n])=>{const on=filters[2]===ch;const isTop=topCh&&topCh[0]===ch;return <Pressable key={ch} accessibilityRole="button" accessibilityLabel={`Chapter ${ch}, ${n} observations`} accessibilityState={{selected:on}} onPress={()=>choose(2,ch)} style={({hovered}:any)=>({flex:1,height:'100%',justifyContent:'flex-end',alignItems:'center',gap:6,opacity:filters[2]&&!on?0.4:hovered?0.85:1})}>
    <Text style={{color:colors.ink,fontSize:12,fontWeight:'700'}}>{n}</Text>
    <View style={{width:'72%',maxWidth:56,height:`${Math.max(2,n/chMax*82)}%`,borderTopLeftRadius:6,borderTopRightRadius:6,backgroundColor:on||isTop?colors.navy:colors.steel}}/>
   </Pressable>;})}
  </View>
  <View style={{flexDirection:'row',gap:10,marginTop:-8}}>
   {chapters.map(([ch])=><Text key={ch} style={{flex:1,textAlign:'center',color:filters[2]===ch?colors.navy:colors.muted,fontSize:12,fontWeight:filters[2]===ch?'700':'500'}}>Ch {ch}</Text>)}
  </View>
  {!chapters.length&&<Text style={{color:colors.muted}}>No chapters match.</Text>}
 </View>

 <View style={[card,{padding:0,overflow:'hidden'}]}>
  <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',alignItems:'flex-end',gap:8,paddingHorizontal:20,paddingTop:18,paddingBottom:14,borderBottomWidth:1,borderColor:colors.line}}>
   <View style={{gap:2}}><Text style={{color:colors.ink,fontSize:16,fontWeight:'700'}}>Observations</Text><Text style={{color:colors.muted,fontSize:12.5}}>{total.toLocaleString()} matching · sorted by CVIQ question · tap a code to filter</Text></View>
  </View>
  {shown.map((r,i)=>{const id=`${page}-${i}-${r.fields[3]}`;const long=(r.observation||'').length>260;const open=!!expanded[id];const extra=[r.fields[5],r.fields[6]].filter(x=>x&&x!=='Not specified');return <View key={page*PAGE+i} style={{flexDirection:'row',gap:16,paddingHorizontal:20,paddingVertical:16,borderBottomWidth:1,borderColor:colors.line,backgroundColor:i%2?colors.surfaceAlt:'transparent'}}>
   <Pressable accessibilityRole="button" accessibilityLabel={`Filter by CVIQ ${r.fields[3]}`} onPress={()=>choose(3,r.fields[3])} style={({hovered}:any)=>({alignSelf:'flex-start',minWidth:64,alignItems:'center',paddingHorizontal:8,paddingVertical:5,borderRadius:7,borderWidth:1,borderColor:filters[3]===r.fields[3]?colors.navy:colors.line,backgroundColor:hovered?colors.infoBg:colors.surface})}><Text style={{fontFamily:mono.regular,fontSize:12.5,color:colors.navy}}>{r.fields[3]}</Text></Pressable>
   <View style={{flex:1,gap:10}}>
    <View style={{gap:4}}><Text selectable numberOfLines={long&&!open?3:undefined} style={{color:colors.ink,fontSize:14.5,lineHeight:22}}>{r.observation||'—'}</Text>{long?<Pressable accessibilityRole="button" onPress={()=>setExpanded(e=>({...e,[id]:!open}))} style={{alignSelf:'flex-start'}}><Text style={{color:colors.navy,fontSize:13,fontWeight:'600'}}>{open?'Show less':'Show more'}</Text></Pressable>:null}</View>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
     <Chip text={r.fields[0]} tint={colorOf(0,r.fields[0])}/>
     <Chip text={r.fields[4]} tint={colorOf(4,r.fields[4])}/>
     <Chip text={`Ch ${r.fields[2]}`}/>
     {extra.map(x=><Chip key={x} text={x}/>)}
    </View>
   </View>
  </View>;})}
  {!total&&<Text style={{color:colors.muted,padding:20}}>No observations match the current search and filters.</Text>}
  <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',gap:10,paddingHorizontal:20,paddingVertical:14}}>
   <Text style={{color:colors.muted,fontSize:13}}>{total?`Showing ${page*PAGE+1}–${Math.min(total,(page+1)*PAGE)} of ${total.toLocaleString()}`:'Nothing to show'}</Text>
   <View style={{flexDirection:'row',alignItems:'center',gap:8}}>{pagerBtn('Previous',!page,()=>setPage(p=>p-1))}<Text style={{color:colors.muted,fontSize:13,paddingHorizontal:6}}>{page+1} / {pages}</Text>{pagerBtn('Next',page+1>=pages,()=>setPage(p=>p+1))}</View>
  </View>
 </View>

 <Text style={{color:colors.faint,fontSize:12.5}}>Reviewed observation library · counts are records, not inspection rates. No vessel identifiers or inspection dates in source, so trends and vessel comparisons are not available.</Text>
 </View>;
}
