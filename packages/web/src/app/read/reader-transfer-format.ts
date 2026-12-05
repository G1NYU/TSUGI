/* eslint-disable lingui/no-unlocalized-strings -- Fixed MAL XML and universal transfer field values are external file formats, not UI copy. */
import { validateMalEntries, type MalEntry, type MalStatus } from '../../lib/mal-collection';
import type { Link } from '../../lib/backup/mal-manga';

type SourceTitle = { title:string; identity:string; sourceId:string };
const status:Record<MalStatus,string>={'active':'Reading','completed':'Completed','on-hold':'On hold','dropped':'Dropped','planned':'Plan to read'};

/** Flat records for MangaBaka's Universal Importer. Source titles without a
 * confirmed MAL mapping are exported by title only. Native chapter counts
 * are not tracker progress; never guess an ordinal or a remote ID. */
export function mangaBakaTransferRows(local:readonly SourceTitle[],entries:MalEntry[],links:readonly Link[]) {
  const validated=validateMalEntries(entries,'manga');
  const ids=new Set(validated.map(row=>row.malId));
  const linked=new Set(links.filter(row=>ids.has(row.malId)).map(row=>row.sourceId+':'+row.identity));
  const rows:{title:string;mal_id:number|null;status:string|null;chapters_read:number|null;volumes_read:number|null;score_out_of_10:number|null}[]=validated.map(row=>({
    title:row.title,mal_id:row.malId,status:status[row.status],chapters_read:row.progress,volumes_read:row.volumesRead,score_out_of_10:row.score||null,
  }));
  for(const row of local) {
    if(!row.title.trim()||row.title.length>512||/[\u0000-\u001f\u007f-\u009f]/.test(row.title))throw Error('invalid-title');
    if(!linked.has(row.sourceId+':'+row.identity))rows.push({title:row.title,mal_id:null,status:null,chapters_read:null,volumes_read:null,score_out_of_10:null});
  }
  if(rows.length>4000)throw Error('export-limit');
  return rows;
}

/** Export reviewed MAL identities and the stored list snapshot only. */
export function exportMalMangaXml(entries:MalEntry[]):string {
  const entities:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'};
  const escape=(value:string)=>value.replace(/[&<>"']/g,char=>entities[char]??char);
  const rows=validateMalEntries(entries,'manga');
  if(!rows.length)throw Error('empty-list');
  const body=rows.map(row=>'<manga><manga_mangadb_id>'+row.malId+'</manga_mangadb_id><manga_title>'+escape(row.title)+'</manga_title><manga_type>'+escape(row.format)+'</manga_type><manga_chapters>'+row.total+'</manga_chapters><manga_volumes>'+row.volumesTotal+'</manga_volumes><my_read_chapters>'+row.progress+'</my_read_chapters><my_read_volumes>'+row.volumesRead+'</my_read_volumes><my_status>'+escape(status[row.status])+'</my_status><my_score>'+row.score+'</my_score></manga>').join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<myanimelist>\n'+body+'\n</myanimelist>\n';
}
