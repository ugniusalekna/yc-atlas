import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {semanticFingerprint,semanticText} from './directory.mjs';

export function validateSnapshot(data,maps){
 const invalid=()=>{throw new Error('The updated directory and description maps failed validation.');};
 if(!Array.isArray(data?.companies)||!data.companies.length||!Array.isArray(data.topics)||!data.topics.length||!maps?.meta||!maps.layouts)invalid();
 const ids=new Set(data.companies.map(c=>c.id)),topicIds=new Set(data.topics.map(t=>t.id));
 if(ids.size!==data.companies.length||data.companies.some(c=>!Number.isInteger(c.id)||!c.name||!c.slug||!Array.isArray(c.topics)||c.topics.some(id=>!topicIds.has(id))))invalid();
 const hash=semanticFingerprint(data.companies);
 if(data.meta?.semanticSourceHash!==hash||maps.meta.sourceHash!==hash||maps.meta.companyCount!==data.companies.length)invalid();
 if(data.meta.total!==undefined&&data.meta.total!==data.companies.length)invalid();
 for(const topic of ['all',...topicIds]){
  const layout=maps.layouts[topic],members=data.companies.filter(c=>topic==='all'||c.topics.includes(topic));
  if(!layout?.points||!Array.isArray(layout.clusters)||!Array.isArray(layout.unplaced))invalid();
  const expected=new Set(members.map(c=>c.id)),placed=new Set(Object.keys(layout.points).map(Number)),missing=new Set(layout.unplaced),groups=new Map(layout.clusters.map(g=>[g.id,g]));
  if(missing.size!==layout.unplaced.length||placed.size+missing.size!==expected.size)invalid();
  const counts=new Map();
  for(const [id,p]of Object.entries(layout.points)){
   if(!expected.has(Number(id))||!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)||p[0]<0||p[0]>1||p[1]<0||p[1]>1||!groups.has(p[2]))invalid();
   counts.set(p[2],(counts.get(p[2])||0)+1);
   if(!Array.isArray(layout.neighbors?.[id])||layout.neighbors[id].some(other=>other===Number(id)||!placed.has(other)))invalid();
  }
  for(const c of members)if(semanticText(c)?!placed.has(c.id):!missing.has(c.id))invalid();
  for(const id of missing)if(!expected.has(id)||placed.has(id))invalid();
  for(const g of layout.clusters)if(g.count!==(counts.get(g.id)||0))invalid();
 }
 return data;
}
export async function readSnapshot(directory){
 const [data,maps]=await Promise.all(['companies','semantic'].map(name=>readFile(path.join(directory,name+'.json'),'utf8').then(JSON.parse)));
 validateSnapshot(data,maps);return{data,maps};
}
